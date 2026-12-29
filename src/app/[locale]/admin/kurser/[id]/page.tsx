'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import clsx from 'clsx';
import NoteEdit from '@/components/NoteEdit';
import AdminShell from '@/components/admin/AdminShell';
import { MapPin } from 'lucide-react';
import { KurserSideList } from '@/components/admin/SideLists';
import KindBadge from '@/components/admin/KindBadge';
import CheckInModal from '@/components/CheckInModal';
import IdScan from '@/components/admin/IdScan';
import { DEL_LABEL, buildTsReportXml, reportBookings, reportParts, type Del } from '@/lib/tsReport';
import { COMBO_PARTS, COMBO_PARTS_LABEL, courseKind, type ComboParts } from '@/lib/courseKind';
import { normalizePersonnummer } from '@/lib/pnr';
import { Badge, Button, Card, Checkbox, Select, formatDate } from '@/components/admin/ui';
import { CREDIT_METHOD_LABEL } from '@/lib/schoolCreditLabels';
import { ReservationFields, newReservation, reservationPayload, useReservationData, type ReservationDraft } from '@/components/admin/Reservations';
import type { SameDayHit } from '@/lib/sameDay';
import { useAuth } from '@/context/AuthContext';
import { isOwner } from '@/lib/owner';

interface Kurs {
  id: number;
  title: string;
  courseType: string;
  behorighet: string;
  coursePrice: number;
  discountPrice: number | null;
  location: string;
  filial: { id: number; name: string; bana: string };
  startTime: string;
  endTime: string;
  seatLimit: number;
  status: 'planned' | 'completed' | 'canceled';
  selfBooking: boolean;
  reportToTS: boolean;
  reportedAt: string | null;
  internalNotes: string;
  instructors: { id: number; name: string }[];
  schoolAllocations: Reservation[];
}

interface Participant {
  bookingId: number;
  coupon: { code: string; discount: number } | null;
  studentId: number | null;
  name: string;
  phone: string;
  email: string;
  personnummer: string;
  status: string;
  bookedBy: string;
  schoolName: string | null;
  schoolUserId: number | null;
  schoolLocked: string | null;
  note: string | null;
  price: number;
  priceOverride: number | null;
  invoiced: boolean;
  /** Skolan har inget pris för kursen – ordinarie pris används */
  schoolPriceMissing?: boolean;
  /** Skolelev som betalat en del själv – dras av på skolans faktura */
  studentPaid: { id: number; amount: number; method: string; invoiceId: number | null; note: string }[];
  comboParts: ComboParts;
  payment: { amount: number; provider: string; status: string; createdAt: string; note: string } | null;
  paid: boolean;
  /** Registrerad av personal – räknas när ägaren godkänt */
  pendingPayment: { amount: number; provider: string; note: string; createdByName: string; createdAt: string } | null;
  attendance: string;
  result: string | null;
  checkedInAt: string | null;
  checkedInBy: string | null;
  checkInInstructor: string | null;
  idType: string | null;
}

const tz = { timeZone: 'Europe/Stockholm' } as const;
const hm = (iso: string) => new Date(iso).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', ...tz });
const kr = (n: number) => `${n.toLocaleString('sv-SE')} kr`;
const STATUS_LABEL = { planned: 'Planerad', completed: 'Genomförd', canceled: 'Inställd' } as const;
const PROVIDER_LABEL: Record<string, string> = { cash: 'Kontant', card: 'Kort', swish: 'Swish', Swish: 'Swish', invoice: 'Faktura', manual: 'Manuell', Klarna: 'Klarna', free: 'Gratis', stripe: 'Kort', stripe_klarna: 'Klarna' };
const ID_LABEL: Record<string, string> = { korkort: 'körkort', pass: 'pass', nationellt_id: 'nationellt id-kort', id_kort: 'id-kort' };

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function KursPage({ params }: { params: { id: string } }) {
  const sideList = <KurserSideList activeId={Number(params.id)} />;
  const locale = useLocale();
  const [kurs, setKurs] = useState<Kurs | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  // Trafikskolor att välja vid incheckningen (skolan faktureras för eleven)
  const [schools, setSchools] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    fetch('/api/admin/school-accounts').then(r => r.json()).then(d => setSchools((d.accounts ?? []).map((a: { id: number; name: string }) => ({ id: a.id, name: a.name })).sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'sv'))));
  }, []);
  const [notFound, setNotFound] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unpaid'>('all');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/kurser/${params.id}`);
    if (!res.ok) { setNotFound(true); return; }
    const data = await res.json();
    setKurs(data.kurs);
    setParticipants(data.participants);
  }, [params.id]);
  useEffect(() => { load(); }, [load]);

  const patchKurs = async (body: Record<string, unknown>) => {
    setBusy(true);
    const res = await fetch(`/api/admin/kurser/${params.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) alert((await res.json()).error ?? 'Något gick fel');
    await load();
  };

  if (notFound) {
    return (
      <AdminShell aside={sideList} title="Kursen hittades inte" back={{ href: '/admin/kurser', label: 'Kurser' }}>
        <p className="text-white/50">Kursen finns inte eller har tagits bort.</p>
      </AdminShell>
    );
  }
  if (!kurs) {
    return (
      <AdminShell aside={sideList} title="Kurs" back={{ href: '/admin/kurser', label: 'Kurser' }}>
        <div className="py-20 flex justify-center"><div className="w-6 h-6 border-2 border-white/50 border-t-transparent rounded-full animate-spin" /></div>
      </AdminShell>
    );
  }

  const active = participants.filter(p => p.status !== 'Canceled');
  const canceled = participants.filter(p => p.status === 'Canceled');
  const selfPaying = active.filter(p => !p.schoolName);
  const unpaid = selfPaying.filter(p => !p.paid);
  const paidCount = selfPaying.length - unpaid.length;
  const outstanding = unpaid.reduce((sum, p) => sum + p.price, 0);
  const value = active.reduce((sum, p) => sum + p.price, 0);
  const shown = filter === 'unpaid' ? unpaid : active;
  const price = kurs.discountPrice ?? kurs.coursePrice;
  const isPast = new Date(kurs.endTime) < new Date();
  const isKombo = courseKind(kurs.courseType) === 'kombo';

  const start = new Date(kurs.startTime);
  const dateLine = (() => {
    const d = start.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', ...tz });
    return `${d.charAt(0).toUpperCase()}${d.slice(1)} · ${hm(kurs.startTime)}–${hm(kurs.endTime)}`;
  })();
  // Hur långt till kursen (räknat i svenska kalenderdagar)
  const countdown = (() => {
    const day = (x: Date) => new Date(x.toLocaleDateString('sv-SE', tz) + 'T00:00:00Z').getTime();
    const n = Math.round((day(start) - day(new Date())) / 86_400_000);
    if (n === 0) return isPast ? 'idag (klar)' : 'idag';
    if (n === 1) return 'imorgon';
    if (n === -1) return 'igår';
    return n > 0 ? `om ${n} dagar` : `för ${-n} dagar sedan`;
  })();
  const part = (o: Intl.DateTimeFormatOptions) => start.toLocaleDateString('sv-SE', { ...o, ...tz }).replace('.', '');
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(kurs.location)}`;
  const free = kurs.seatLimit - active.length;

  const reportLabel = !kurs.reportToTS ? 'Rapporteras ej'
    : kurs.reportedAt ? `Rapporterad ${formatDate(kurs.reportedAt, { day: 'numeric', month: 'short' })}`
    : 'Inte rapporterad';

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [
      ['Namn', 'Personnummer', 'Telefon', 'E-post', 'Bokad av', ...(isKombo ? ['Delar'] : []), 'Pris', 'Betalning', 'Närvaro', 'Incheckad'],
      ...active.map(p => [
        p.name, p.personnummer, p.phone, p.email, p.schoolName ?? 'Elev', ...(isKombo ? [COMBO_PARTS_LABEL[p.comboParts]] : []), String(p.price),
        p.schoolName ? 'Faktureras skolan' : p.paid ? `Betald${p.payment ? ` (${PROVIDER_LABEL[p.payment.provider] ?? p.payment.provider})` : ''}` : p.pendingPayment ? 'Väntar på godkännande' : 'Inte betald',
        ATTENDANCE_OPTIONS.find(a => a.value === p.attendance)?.label ?? p.attendance,
        p.checkedInAt ? `${formatDate(p.checkedInAt)} ${hm(p.checkedInAt)}` : '',
      ]),
    ];
    const date = new Date(kurs.startTime).toLocaleDateString('sv-SE', tz);
    download(`deltagare-${date}.csv`, '﻿' + rows.map(r => r.map(esc).join(';')).join('\n'), 'text/csv;charset=utf-8');
  };

  const exportXml = (del: Del) => {
    if (!kurs.filial.bana) {
      alert(`Banans namn saknas för filialen ${kurs.filial.name}. Fyll i det under Filialer → Redigera först.`);
      return;
    }
    const date = new Date(kurs.startTime).toLocaleDateString('sv-SE', tz);
    const elever = reportBookings(kurs.courseType, del, active).map(p => ({ personnummer: p.personnummer, name: p.name }));
    if (elever.length === 0) { alert(`Ingen elev gör ${DEL_LABEL[del]} på den här kursen.`); return; }
    const skipped = elever.filter(e => !normalizePersonnummer(e.personnummer));
    if (skipped.length && !confirm(`${skipped.map(e => e.name).join(', ')} saknar giltigt personnummer och tas inte med i rapporten. Fortsätt?`)) return;
    const xml = buildTsReportXml({ bana: kurs.filial.bana, behorighet: kurs.behorighet, del, utbDatum: date, elever });
    download(`rapport-${date}-${del.toLowerCase()}-kurs${kurs.id}.xml`, xml, 'application/xml;charset=utf-8');
  };

  return (
    <AdminShell aside={sideList}
      title={kurs.title}
      lead={
        <div className={clsx('hidden sm:block shrink-0 w-[72px] rounded-2xl bg-[#1c1c1f] border border-white/10 text-center py-2 mt-1', kurs.status === 'canceled' && 'opacity-50')}>
          <p className="text-[11px] font-bold uppercase tracking-wider text-red-400">{part({ month: 'short' })}</p>
          <p className="font-headline text-2xl sm:text-3xl font-extrabold leading-none my-0.5">{part({ day: 'numeric' })}</p>
          <p className="text-[11px] font-semibold uppercase text-white/50">{part({ weekday: 'short' })}</p>
        </div>
      }
      subtitle={
        <p className={clsx('mt-1.5 text-base sm:text-lg text-white/80', kurs.status === 'canceled' && 'line-through text-white/40')}>
          {dateLine}
          {kurs.status !== 'canceled' && <span className={clsx('ml-2 text-sm font-semibold', isPast ? 'text-white/40' : 'text-emerald-300')}>· {countdown}</span>}
        </p>
      }
      back={{ href: '/admin/kurser', label: 'Kurser' }}
      actions={<Link href={`/${locale}/admin/kurser/${kurs.id}/redigera`} className="inline-flex items-center h-11 px-5 rounded-full bg-white/10 border border-white/10 text-sm font-semibold hover:bg-white/15">Redigera</Link>}
    >
      <div className="-mt-4 mb-8">
        <div className="flex items-center gap-2 mb-1.5">
          <KindBadge type={kurs.courseType} />
          <span className="text-xs font-bold uppercase tracking-[0.12em] text-white/60">
            {kurs.status === 'canceled' ? 'Inställd' : kurs.reportToTS && !kurs.reportedAt ? 'Ska rapporteras' : kurs.filial.name}
          </span>
        </div>
        <p className="text-white/70">
          <a href={mapUrl} target="_blank" rel="noopener noreferrer" title="Öppna i Google Maps" className="inline-flex items-center gap-1 hover:text-white underline-offset-2 hover:underline">
            <MapPin className="w-4 h-4 shrink-0" strokeWidth={1.75} />{kurs.location}
          </a>
          <span className="text-white/40"> · </span>{kr(price)}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat value={`${active.length}/${kurs.seatLimit}`} label="Anmälda av platser">
          {kurs.status !== 'canceled' && (<>
          <div className="mt-3 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div className={clsx('h-full rounded-full', free <= 0 ? 'bg-red-500' : free <= 2 ? 'bg-amber-400' : 'bg-emerald-400')} style={{ width: `${Math.min(100, (active.length / Math.max(1, kurs.seatLimit)) * 100)}%` }} />
          </div>
          <p className={clsx('text-xs font-semibold mt-1.5', free <= 0 ? 'text-red-400' : free <= 2 ? 'text-amber-300' : 'text-emerald-300')}>
            {free < 0 ? `Överbokad med ${-free}` : free === 0 ? 'Fullt' : free === 1 ? '1 plats kvar' : `${free} platser kvar`}
          </p>
          </>)}
        </Stat>
        <Stat value={STATUS_LABEL[kurs.status]} label="Status" tone={kurs.status === 'canceled' ? 'red' : kurs.status === 'completed' ? 'green' : undefined} />
        <Stat value={reportLabel} label="Rapportering" tone={kurs.reportedAt ? 'green' : undefined} muted={!kurs.reportToTS} />
        <Stat value={kr(value)} label="Värde" muted={value === 0} />
      </div>

      <div className="grid lg:grid-cols-[1.25fr_1fr] lg:group-[.split]/shell:grid-cols-1 2xl:group-[.split]/shell:grid-cols-[1.25fr_1fr] gap-4 items-start">
        <Card
          title="Deltagare"
          aside={
            <div className="flex gap-2">
              <Link href={`/${locale}/admin/kurser/${kurs.id}/lista`} target="_blank" className="h-9 px-3.5 inline-flex items-center rounded-full bg-white/10 text-sm font-semibold hover:bg-white/15">Lista (PDF)</Link>
              <button onClick={exportCsv} className="h-9 px-3.5 rounded-full bg-white/10 text-sm font-semibold hover:bg-white/15">CSV</button>
            </div>
          }
        >
          {active.length === 0 ? (
            <p className="text-sm text-white/60">Inga anmälda än. Anmäl elever nedan{kurs.selfBooking ? ', eller låt dem anmäla sig själva på webbplatsen' : ''}.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-4">
                {([['all', 'Alla', active.length], ['unpaid', 'Inte betalda', unpaid.length]] as const).map(([key, label, n]) => (
                  <button
                    key={key}
                    onClick={() => setFilter(key)}
                    className={clsx('h-9 px-4 rounded-full text-sm font-semibold transition',
                      filter === key ? 'bg-white text-black' : 'bg-transparent border border-white/15 text-white/70 hover:text-white')}
                  >
                    {label} <span className="ml-1 opacity-60">{n}</span>
                  </button>
                ))}
                <span className="text-sm ml-auto">
                  <span className="text-emerald-400 font-semibold">{paidCount} betalda</span>
                  <span className="text-white/40"> · </span>
                  <span className={unpaid.length ? 'text-red-400 font-semibold' : 'text-white/50'}>{unpaid.length} inte betald{unpaid.length === 1 ? '' : 'a'}</span>
                  {outstanding > 0 && <span className="text-white/50"> · {kr(outstanding)} kvar att få in</span>}
                </span>
              </div>
              <div className="divide-y divide-white/5 -mx-5 sm:-mx-6">
                {shown.map(p => <ParticipantRow key={p.bookingId} p={p} locale={locale} onChange={load} behorighet={kurs.behorighet} canCheckIn={kurs.status !== 'canceled'} instructors={kurs.instructors} schools={schools} isKombo={isKombo} />)}
                {shown.length === 0 && <p className="px-6 py-4 text-sm text-white/50">Alla har betalat.</p>}
              </div>
            </>
          )}

          {kurs.status !== 'canceled' && <AddStudent kursId={kurs.id} onAdded={load} locale={locale} isKombo={isKombo} />}
          {kurs.status !== 'canceled' && <IdScan kursId={kurs.id} courseStart={kurs.startTime} instructors={kurs.instructors} onDone={load} isKombo={isKombo} />}

          {canceled.length > 0 && (
            <details className="mt-5 text-sm">
              <summary className="cursor-pointer text-white/50 hover:text-white">{canceled.length} avbokade</summary>
              <ul className="mt-2 space-y-1 text-white/50">
                {canceled.map(p => <li key={p.bookingId}>{p.name} · {p.personnummer}</li>)}
              </ul>
            </details>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Åtgärder">
            <div className="flex flex-wrap gap-2">
              {kurs.status === 'canceled' ? (
                <Button onClick={() => patchKurs({ status: 'planned' })} disabled={busy}>Återställ kursen</Button>
              ) : (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    const msg = active.length
                      ? `Ställ in kursen?\n\n${active.length} anmälda får INTE automatiskt besked. Flytta eller avboka dem och återbetala eventuella betalningar.`
                      : 'Ställ in kursen? Den försvinner från webbplatsen.';
                    if (confirm(msg)) patchKurs({ status: 'canceled' });
                  }}
                >
                  Ställ in kursen
                </Button>
              )}
              {kurs.status === 'planned' && isPast && <Button onClick={() => patchKurs({ status: 'completed' })} disabled={busy}>Markera som genomförd</Button>}
              {kurs.status === 'completed' && <Button onClick={() => patchKurs({ status: 'planned' })} disabled={busy}>Ångra genomförd</Button>}
              {isPast && participants.some(p => p.payment?.provider === 'Klarna' && p.payment.status === 'Authorized') && (
                <Button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    const res = await fetch('/api/admin/klarna/settle', { method: 'POST' });
                    const d = await res.json().catch(() => ({}));
                    setBusy(false);
                    alert(res.ok ? `Klarna: ${d.captured.length} dragna, ${d.released.length} släppta${d.failed.length ? `, ${d.failed.length} misslyckades` : ''}` : d.error ?? 'Något gick fel');
                    await load();
                  }}
                >
                  Dra Klarna-betalningar nu
                </Button>
              )}
            </div>

            {kurs.reportToTS && kurs.status !== 'canceled' && (
              <div className="mt-5 pt-5 border-t border-white/5">
                <p className="text-sm font-semibold mb-1">Rapportering till Transportstyrelsen</p>
                <p className="text-sm text-white/50 mb-3">
                  {isKombo
                    ? 'Ladda ner en fil för Risk 1 (teori) och en för Risk 2 (praktik) – bara elever som gör delen kommer med. '
                    : 'Ladda ner XML-filen med deltagarnas personnummer och skicka in den. '}
                  Markera sedan kursen som rapporterad. Elever som uteblev eller avanmälde sig sent tas inte med.
                </p>
                <div className="flex flex-wrap gap-2">
                  {/* Kombo: en knapp per del – Risk 1 (teori) och Risk 2 (praktik) rapporteras i var sin fil */}
                  {reportParts(kurs.courseType).map(del => (
                    <Button key={del} onClick={() => exportXml(del)} disabled={active.length === 0}>
                      {isKombo ? `Ladda ner ${DEL_LABEL[del]} · ${reportBookings(kurs.courseType, del, active).length}` : 'Ladda ner XML'}
                    </Button>
                  ))}
                  {kurs.reportedAt
                    ? <Button onClick={() => patchKurs({ reported: false })} disabled={busy}>Ångra rapporterad</Button>
                    : <Button variant="primary" onClick={() => patchKurs({ reported: true })} disabled={busy || active.length === 0}>Markera som rapporterad</Button>}
                </div>
              </div>
            )}
          </Card>

          <ReservationsCard kurs={kurs} participants={participants} onChange={load} />

          <Card title="Detaljer">
            <dl className="space-y-3 text-sm">
              <Detail label="Filial">{kurs.filial.name}</Detail>
              <Detail label="Lärare">{kurs.instructors.length ? kurs.instructors.map(i => i.name).join(', ') : 'Ingen tilldelad'}</Detail>
              <Detail label="Bokning">{kurs.selfBooking ? 'Syns på webbplatsen' : 'Bara admin och trafikskolor'}</Detail>
              {kurs.internalNotes && <Detail label="Anteckningar"><span className="whitespace-pre-wrap">{kurs.internalNotes}</span></Detail>}
            </dl>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}

function Stat({ value, label, tone, muted, children }: { value: string; label: string; tone?: 'green' | 'red'; muted?: boolean; children?: React.ReactNode }) {
  // Långa värden (t.ex. "Inte rapporterad") får mindre text så att ordet inte bryts mitt i
  const long = value.length > 10;
  return (
    <div className="rounded-3xl bg-[#1c1c1f] p-5 min-w-0">
      <p className={clsx('font-headline font-extrabold leading-tight [overflow-wrap:normal] [word-break:normal] hyphens-manual',
        long ? 'text-base sm:text-lg xl:text-xl' : 'text-lg sm:text-xl xl:text-2xl',
        tone === 'green' && 'text-emerald-300', tone === 'red' && 'text-red-400', muted && 'text-white/40')}>
        {value}
      </p>
      <p className="text-sm text-white/50 mt-1">{label}</p>
      {children}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <dt className="w-28 shrink-0 text-white/50">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

const ATTENDANCE_OPTIONS = [
  { value: 'registered', label: 'Anmäld' },
  { value: 'attended', label: 'Deltog' },
  { value: 'no_show', label: 'Uteblev' },
  { value: 'late_cancel', label: 'Sen avanmälan' },
];

function ParticipantRow({ p, locale, onChange, behorighet, canCheckIn, instructors, schools, isKombo }: {
  schools: { id: number; name: string }[];
  isKombo: boolean;
  p: Participant;
  locale: string;
  onChange: () => Promise<void>;
  behorighet: string;
  canCheckIn: boolean;
  instructors: { id: number; name: string }[];
}) {
  const { user } = useAuth();
  const owner = isOwner(user);
  const [checkingIn, setCheckingIn] = useState(false);
  const [paying, setPaying] = useState(false);
  const [amount, setAmount] = useState(String(p.price));
  const [provider, setProvider] = useState('cash');
  const [busy, setBusy] = useState(false);
  const [editingPrice, setEditingPrice] = useState(false);
  const [priceInput, setPriceInput] = useState(String(p.price));
  // Priset går inte att ändra när eleven har betalat eller finns på en faktura
  const priceLocked = !!p.payment || p.invoiced;

  const call = async (url: string, method: string, body: unknown) => {
    setBusy(true);
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) alert((await res.json()).error ?? 'Något gick fel');
    await onChange();
    setBusy(false);
  };

  const savePrice = async (value: number | null) => {
    await call(`/api/admin/deltagare/${p.bookingId}`, 'PATCH', { price: value });
    setEditingPrice(false);
  };

  const [payer, setPayer] = useState<'student' | 'school'>('student');
  const [payNote, setPayNote] = useState('');
  const [schoolId, setSchoolId] = useState('');

  // Telefonbokning: Swish-förfrågan till elevens telefon
  const [swishPhone, setSwishPhone] = useState(p.phone ?? '');
  const [swishReq, setSwishReq] = useState<{ id: string; status: string; error?: string } | null>(null);
  const sendSwish = async () => {
    setBusy(true);
    const res = await fetch(`/api/admin/deltagare/${p.bookingId}/swish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: swishPhone, amount: Number(amount) }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setSwishReq({ id: '', status: 'FAILED', error: d.error ?? 'Något gick fel' }); return; }
    setSwishReq({ id: d.swishRequestId, status: 'CREATED' });
  };
  useEffect(() => {
    if (!swishReq?.id || swishReq.status !== 'CREATED') return;
    let stop = false;
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      const d = await fetch(`/api/admin/deltagare/${p.bookingId}/swish?id=${swishReq.id}`).then(r => r.json()).catch(() => ({}));
      if (stop) return;
      if (d.status === 'PAID') { setSwishReq(null); setPaying(false); await onChange(); return; }
      if (['DECLINED', 'ERROR', 'CANCELLED'].includes(d.status)) { setSwishReq({ ...swishReq, status: d.status, error: d.errorMessage ?? undefined }); return; }
      // Swish ger eleven ca 3 minuter
      if (Date.now() - started > 4 * 60_000) { setSwishReq({ ...swishReq, status: 'TIMEOUT' }); return; }
      setTimeout(tick, 2500);
    };
    const t = setTimeout(tick, 2500);
    return () => { stop = true; clearTimeout(t); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swishReq?.id, swishReq?.status]);

  const pay = async () => {
    if (provider === 'swishreq') return sendSwish();
    if (payer === 'school') await call(`/api/checkin/${p.bookingId}/school`, 'PATCH', { schoolUserId: Number(schoolId) });
    else {
      const body = { amount: Number(amount), provider, note: payNote };
      setBusy(true);
      let res = await fetch(`/api/admin/bookings/${p.bookingId}/payment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      let d = await res.json().catch(() => ({}));
      // Redan betalt på en annan bokning samma dag – fråga innan pengarna räknas två gånger
      if (res.status === 409 && d.duplicatePayment) {
        const again = confirm(`⚠️ ${d.error}

Om det är samma betalning: tryck Avbryt, avboka den här bokningen och flytta den betalda hit (Flytta).

Registrera ändå en NY betalning?`);
        if (!again) { setBusy(false); return; }
        res = await fetch(`/api/admin/bookings/${p.bookingId}/payment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, confirmDuplicate: true }) });
        d = await res.json().catch(() => ({}));
      }
      if (!res.ok) alert(d.error ?? 'Något gick fel');
      else if (d.message) alert(d.message);
      await onChange();
      setBusy(false);
    }
    setPaying(false);
  };

  // Ägaren godkänner / avvisar en betalning som personal registrerat
  const decide = async (action: 'approve' | 'reject') => {
    if (action === 'reject' && !confirm(`Avvisa betalningen för ${p.name}? Bokningen förblir obetald.`)) return;
    await call(`/api/admin/bookings/${p.bookingId}/payment/approve`, 'POST', { action });
  };

  const [partPay, setPartPay] = useState<{ amount: string; method: string; note: string } | null>(null);
  const [moving, setMoving] = useState(false);

  const savePartPay = async () => {
    if (!partPay) return;
    await call('/api/admin/skolsaldo', 'POST', { bookingId: p.bookingId, amount: Number(partPay.amount), method: partPay.method, note: partPay.note });
    setPartPay(null);
  };

  const removePartPay = (id: number, amount: number) => {
    if (!confirm(`Ta bort elevens betalning på ${kr(amount)}? Den dras då inte av på skolans faktura.`)) return;
    call(`/api/admin/skolsaldo?id=${id}`, 'DELETE', {});
  };

  const removeSchool = () => {
    if (!confirm(`Ta bort ${p.schoolName} som betalare? ${p.name} blir då obetald och får betala själv.`)) return;
    call(`/api/checkin/${p.bookingId}/school`, 'PATCH', { schoolUserId: null });
  };

  const cancel = () => {
    if (!confirm(`Avboka ${p.name}?${p.payment ? '\n\nBetalningen återbetalas inte automatiskt.' : ''}`)) return;
    const notify = !!p.email && confirm('Skicka avbokningsbekräftelse via e-post till eleven?');
    setBusy(true);
    fetch(`/api/admin/deltagare/${p.bookingId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cancel: true, notify }) })
      .then(r => r.json().then(d => { if (!r.ok) alert(d.error ?? 'Något gick fel'); else if (d.message) alert(d.message); }))
      .finally(async () => { await onChange(); setBusy(false); });
  };

  return (
    <div className="px-5 sm:px-6 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {p.studentId
            ? <Link href={`/${locale}/admin/elever/${p.studentId}`} className="font-bold hover:underline">{p.name}</Link>
            : <span className="font-bold">{p.name}</span>}
          <p className="text-sm text-white/50 truncate">{[p.phone, p.email].filter(Boolean).join(' · ') || 'Inga kontaktuppgifter'}</p>
          <NoteEdit key={p.note ?? ''} note={p.note} suffix={p.schoolName ? ` – delas med ${p.schoolName}` : ''} onSave={async (text) => {
            const res = await fetch(`/api/admin/deltagare/${p.bookingId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: text }) });
            if (!res.ok) return (await res.json().catch(() => ({}))).error ?? 'Något gick fel';
            await onChange();
            return null;
          }} />
        </div>
        <div className="flex items-center gap-4 shrink-0">
          {!p.checkedInAt && !p.invoiced && <button onClick={() => setMoving(true)} disabled={busy} className="text-sm text-white/60 hover:text-white">Flytta</button>}
          <button onClick={cancel} disabled={busy} className="text-sm text-white/40 hover:text-red-400">Avboka</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-2 text-sm">
        {p.schoolName ? (
          <><Badge tone="blue">Skola</Badge><span className="text-white/60">{kr(p.price)} – faktureras {p.schoolName}</span>
            {p.schoolPriceMissing && <span className="text-xs text-amber-300">Skolan saknar pris – ordinarie pris används</span>}
            {!p.schoolLocked && <button onClick={removeSchool} disabled={busy} className="text-xs text-white/50 hover:text-white underline">Ta bort skola</button>}</>
        ) : p.payment?.provider === 'Klarna' && p.payment.status === 'Authorized' ? (
          <><Badge tone="blue">Klarna – reserverad</Badge><span className="text-white/60">{kr(p.price)} – dras efter kursen</span></>
        ) : p.payment?.provider === 'Klarna' && p.payment.status === 'Canceled' ? (
          <><Badge>Klarna – släppt</Badge><span className="text-white/60">Reservationen släpptes, inget debiterat</span></>
        ) : p.paid ? (
          <><Badge tone="green">Betald</Badge><span className="text-white/60">
            {kr(p.price)}{p.payment ? ` · ${PROVIDER_LABEL[p.payment.provider] ?? p.payment.provider} ${formatDate(p.payment.createdAt, { day: 'numeric', month: 'short' })}` : ''}
          </span>{p.coupon && <Badge tone="green">Rabattkod {p.coupon.code} −{kr(p.coupon.discount)}</Badge>}
          {p.payment?.note && <span className="text-white/50">📝 {p.payment.note}</span>}</>
        ) : p.pendingPayment ? (
          <><Badge tone="amber">Väntar på godkännande</Badge><span className="text-white/60">
            {kr(p.pendingPayment.amount)} · {PROVIDER_LABEL[p.pendingPayment.provider] ?? p.pendingPayment.provider} · reg. av {p.pendingPayment.createdByName || 'personal'} {formatDate(p.pendingPayment.createdAt, { day: 'numeric', month: 'short' })}
          </span>
          {p.pendingPayment.note && <span className="text-white/50">📝 {p.pendingPayment.note}</span>}
          {p.pendingPayment.amount !== p.price && (
            <span className="text-amber-300 font-semibold">⚠️ {kr(Math.abs(p.price - p.pendingPayment.amount))} {p.pendingPayment.amount < p.price ? 'mindre' : 'mer'} än kurspriset ({kr(p.price)})</span>
          )}
          {owner && <>
            <button onClick={() => decide('approve')} disabled={busy} className="h-8 px-3 rounded-full text-xs font-semibold bg-emerald-500 text-black hover:bg-emerald-400">Godkänn</button>
            <button onClick={() => decide('reject')} disabled={busy} className="text-xs text-white/50 hover:text-red-400 underline">Avvisa</button>
          </>}</>
        ) : (
          <><Badge tone="amber">Inte betald</Badge><span className="text-white/60">{kr(p.price)} – eleven har inte betalat än.</span></>
        )}
        {isKombo && <Badge tone={p.comboParts === 'both' ? 'neutral' : 'amber'}>{COMBO_PARTS_LABEL[p.comboParts]}</Badge>}
        {p.priceOverride != null && !p.payment && <span className="text-xs text-white/40">eget pris</span>}
        {!priceLocked && !editingPrice && (
          <button onClick={() => { setPriceInput(String(p.price)); setEditingPrice(true); }} className="text-xs text-white/50 hover:text-white underline">Ändra pris</button>
        )}
      </div>

      {editingPrice && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <input
            type="number"
            min={0}
            inputMode="numeric"
            value={priceInput}
            onChange={e => setPriceInput(e.target.value)}
            aria-label="Pris för eleven (kr inkl. moms)"
            className="w-28 h-10 px-3 rounded-xl bg-[#26262a] border border-white/10 text-white focus:outline-none focus:border-white/40"
          />
          <span className="text-sm text-white/50">kr inkl. moms</span>
          <Button variant="primary" className="!h-10" disabled={busy || priceInput === '' || !Number.isInteger(Number(priceInput)) || Number(priceInput) < 0} onClick={() => savePrice(Number(priceInput))}>Spara</Button>
          {p.priceOverride != null && <Button className="!h-10" disabled={busy} onClick={() => savePrice(null)}>Ordinarie pris</Button>}
          <Button className="!h-10" onClick={() => setEditingPrice(false)}>Avbryt</Button>
        </div>
      )}

      {p.schoolName && (p.studentPaid.length > 0 || !p.invoiced) && (
        <div className="mt-3 space-y-2">
          {p.studentPaid.map(c => (
            <div key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="green">Eleven betalade {kr(c.amount)}</Badge>
              <span className="text-white/60">{CREDIT_METHOD_LABEL[c.method] ?? ''}{c.note ? ` · ${c.note}` : ''} – {c.invoiceId ? 'avdraget på skolans faktura' : `dras av på ${p.schoolName}s faktura`}</span>
              {!c.invoiceId && <button onClick={() => removePartPay(c.id, c.amount)} disabled={busy} className="text-xs text-white/50 hover:text-red-400 underline">Ta bort</button>}
            </div>
          ))}
          {!p.invoiced && (partPay ? (
            <div className="rounded-2xl bg-white/5 p-4 space-y-3">
              <p className="text-sm text-white/60">Hur mycket betalade {p.name} själv? Beloppet dras av på {p.schoolName}s faktura.</p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={partPay.amount}
                  onChange={e => setPartPay({ ...partPay, amount: e.target.value })}
                  aria-label="Belopp eleven betalade (kr)"
                  placeholder="kr"
                  autoFocus
                  className="w-28 h-10 px-3 rounded-xl bg-[#26262a] border border-white/10 text-white focus:outline-none focus:border-white/40"
                />
                <Select value={partPay.method} onChange={e => setPartPay({ ...partPay, method: e.target.value })} className="!w-32 !h-10" aria-label="Betalsätt">
                  <option value="cash">Kontant</option>
                  <option value="card">Kort</option>
                  <option value="swish">Swish</option>
                </Select>
                <input
                  value={partPay.note}
                  onChange={e => setPartPay({ ...partPay, note: e.target.value })}
                  placeholder="Anteckning (valfritt)"
                  aria-label="Anteckning"
                  className="flex-1 min-w-[12rem] h-10 px-3 rounded-xl bg-[#26262a] border border-white/10 text-white placeholder-white/30 focus:outline-none focus:border-white/40"
                />
              </div>
              <div className="flex gap-2">
                <Button variant="primary" className="!h-10" onClick={savePartPay} disabled={busy || !Number.isInteger(Number(partPay.amount)) || Number(partPay.amount) <= 0}>Spara</Button>
                <Button className="!h-10" onClick={() => setPartPay(null)}>Avbryt</Button>
              </div>
            </div>
          ) : (
            <Button className="!h-10" onClick={() => setPartPay({ amount: '', method: 'cash', note: '' })}>Eleven betalar en del</Button>
          ))}
        </div>
      )}

      {!p.paid && !p.schoolName && !p.pendingPayment && (
        paying ? (
          <div className="mt-3 rounded-2xl bg-white/5 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-white/60 mr-1">Vem betalar?</span>
              {(['student', 'school'] as const).map(v => (
                <button
                  key={v}
                  onClick={() => setPayer(v)}
                  className={clsx('h-9 px-4 rounded-full text-sm font-semibold border transition',
                    payer === v ? 'bg-white text-gray-900 border-white' : 'border-white/15 text-white/70 hover:text-white')}
                >
                  {v === 'student' ? 'Eleven' : 'Trafikskola'}
                </button>
              ))}
            </div>
            {payer === 'student' ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={amount}
                  onChange={e => { setAmount(e.target.value); if (e.target.value === '0') setProvider('free'); else if (provider === 'free') setProvider('cash'); }}
                  aria-label="Belopp (kr)"
                  className="w-28 h-10 px-3 rounded-xl bg-[#26262a] border border-white/10 text-white focus:outline-none focus:border-white/40"
                />
                <Select value={provider} onChange={e => { setProvider(e.target.value); if (e.target.value === 'free') setAmount('0'); else if (amount === '0') setAmount(String(p.price)); }} className="!w-44 !h-10">
                  <option value="cash">Kontant</option>
                  <option value="card">Kort</option>
                  <option value="swish">Swish</option>
                  <option value="free">Gratis (0 kr)</option>
                  <option value="swishreq">Swish-förfrågan</option>
                </Select>
                {provider === 'swishreq' ? (
                  <input
                    type="tel"
                    value={swishPhone}
                    onChange={e => setSwishPhone(e.target.value)}
                    placeholder="Elevens Swish-nummer, t.ex. 070-123 45 67"
                    aria-label="Elevens Swish-nummer"
                    className="flex-1 min-w-[12rem] h-10 px-3 rounded-xl bg-[#26262a] border border-white/10 text-white placeholder-white/30 focus:outline-none focus:border-white/40"
                  />
                ) : <input
                  value={payNote}
                  onChange={e => setPayNote(e.target.value)}
                  placeholder={provider === 'free' ? 'Varför gratis? (krävs) t.ex. gratis omprov' : 'Anteckning (valfritt), t.ex. kontant till Ali'}
                  aria-label="Anteckning"
                  className="flex-1 min-w-[12rem] h-10 px-3 rounded-xl bg-[#26262a] border border-white/10 text-white placeholder-white/30 focus:outline-none focus:border-white/40"
                />}
              </div>
            ) : (
              <div>
                <Select value={schoolId} onChange={e => setSchoolId(e.target.value)} className="!h-10 sm:!w-72" aria-label="Trafikskola">
                  <option value="">Välj trafikskola…</option>
                  {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
                <p className="text-xs text-white/50 mt-1.5">Eleven läggs på skolans faktura med skolans pris.</p>
              </div>
            )}
            {payer === 'student' && provider === 'swishreq' && (
              swishReq?.status === 'CREATED' ? (
                <p className="text-sm text-sky-300 flex items-center gap-2">
                  <span className="w-4 h-4 border-2 border-sky-300 border-t-transparent rounded-full animate-spin" />
                  Väntar på Swish… be eleven öppna Swish-appen och godkänna {kr(Number(amount))}.
                </p>
              ) : swishReq ? (
                <p className="text-sm text-red-300">
                  {swishReq.status === 'TIMEOUT' ? 'Eleven godkände inte i tid.' : swishReq.status === 'DECLINED' ? 'Eleven nekade betalningen.' : swishReq.error ?? 'Swish-betalningen gick inte igenom.'} Bokningen finns kvar – skicka igen eller välj ett annat betalsätt.
                </p>
              ) : (
                <p className="text-xs text-white/50">Eleven får betalningen direkt i Swish-appen. När hen godkänner markeras bokningen som betald automatiskt. På bankutdraget står namn + bokningsnummer.</p>
              )
            )}
            <div className="flex gap-2">
              <Button variant="primary" className="!h-10" onClick={pay} disabled={busy || swishReq?.status === 'CREATED' || (payer === 'student' ? (provider === 'free' ? !payNote.trim() : provider === 'swishreq' ? !swishPhone.trim() || !(Number(amount) > 0) : !(Number(amount) > 0)) : !schoolId)}>
                {payer === 'student' && provider === 'swishreq' ? (swishReq ? 'Skicka igen' : 'Skicka') : 'Bekräfta'}
              </Button>
              <Button className="!h-10" onClick={() => { setPaying(false); setSwishReq(null); }}>Avbryt</Button>
            </div>
          </div>
        ) : (
          <Button className="!h-10 mt-3" onClick={() => setPaying(true)}>Betalning</Button>
        )
      )}

      <p className={clsx('text-sm mt-3', p.checkedInAt ? 'text-emerald-300/90' : 'text-amber-300/90')}>
        {p.checkedInAt
          ? `Incheckad ${hm(p.checkedInAt)}${p.idType ? ` med ${ID_LABEL[p.idType] ?? p.idType}` : ''}${p.checkInInstructor || p.checkedInBy ? ` av ${p.checkInInstructor || p.checkedInBy}` : ''}${p.checkInInstructor && p.checkedInBy && p.checkedInBy !== p.checkInInstructor ? ` · registrerad av ${p.checkedInBy}` : ''}`
          : 'Inte incheckad – legitimation och personnummer ska kontrolleras'}
      </p>

      <div className="flex flex-wrap items-center gap-2 mt-3">
        {canCheckIn && !p.checkedInAt && (
          <Button className="!h-10" onClick={() => setCheckingIn(true)} disabled={busy}>Checka in</Button>
        )}
        {p.checkedInAt && (
          <Button
            className="!h-10"
            disabled={busy}
            onClick={() => confirm(`Ångra incheckningen av ${p.name}? Raden i riskregistret tas bort.`) && call(`/api/checkin/${p.bookingId}`, 'DELETE', {})}
          >
            Ångra incheckning
          </Button>
        )}
        <Select
          value={p.attendance}
          disabled={busy}
          onChange={e => call(`/api/admin/deltagare/${p.bookingId}`, 'PATCH', { attendance: e.target.value })}
          className="!w-44 !h-10"
        >
          {ATTENDANCE_OPTIONS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
        </Select>
        {isKombo && (
          <Select
            value={p.comboParts}
            disabled={busy}
            aria-label="Delar"
            onChange={e => call(`/api/admin/deltagare/${p.bookingId}`, 'PATCH', { comboParts: e.target.value })}
            className="!w-40 !h-10"
          >
            {COMBO_PARTS.map(c => <option key={c} value={c}>{COMBO_PARTS_LABEL[c]}</option>)}
          </Select>
        )}
        {p.result === 'passed' && <Badge tone="green">Godkänd av lärare</Badge>}
      </div>

      {moving && <MoveSheet p={p} onClose={() => setMoving(false)} onMoved={async () => { setMoving(false); await onChange(); }} />}

      {checkingIn && (
        <CheckInModal
          person={{ bookingId: p.bookingId, name: p.name, email: p.email, phone: p.phone, personnummer: p.personnummer, behorighet }}
          onClose={() => setCheckingIn(false)}
          onDone={async () => { setCheckingIn(false); await onChange(); }}
          instructors={instructors}
          comboParts={isKombo ? p.comboParts : undefined}
        />
      )}
    </div>
  );
}

interface MoveOption { id: number; startTime: string; endTime: string; booked: number; seatLimit: number; sameDay: boolean }

/** Flytta eleven till ett annat tillfälle av samma kurs – samma dag först. */
function MoveSheet({ p, onClose, onMoved }: { p: Participant; onClose: () => void; onMoved: () => Promise<void> }) {
  const [options, setOptions] = useState<MoveOption[] | null>(null);
  const [picked, setPicked] = useState<MoveOption | null>(null);
  const [notify, setNotify] = useState(!!p.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/admin/deltagare/${p.bookingId}/flytta`).then(r => r.json()).then(d => setOptions(d.options ?? []));
  }, [p.bookingId]);

  const move = async () => {
    if (!picked) return;
    setBusy(true);
    setError('');
    const res = await fetch(`/api/admin/deltagare/${p.bookingId}/flytta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: picked.id, notify }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) { setError(body.error ?? 'Något gick fel'); return; }
    await onMoved();
  };

  const day = (iso: string) => formatDate(iso, { weekday: 'short', day: 'numeric', month: 'short' });
  const full = (o: MoveOption) => o.booked >= o.seatLimit;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`Flytta ${p.name}`} onClick={e => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-[#1c1c1f] text-white rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-white/60">Flytta elev</p>
            <h2 className="font-headline text-xl font-extrabold mt-1 break-words">{p.name}</h2>
            <p className="text-sm text-white/60 mt-1">Välj ett annat tillfälle av samma kurs. Betalning och skola följer med.</p>
          </div>
          <button onClick={onClose} disabled={busy} aria-label="Stäng" className="w-10 h-10 shrink-0 rounded-full bg-white/10 hover:bg-white/15 text-lg">×</button>
        </div>

        <div className="overflow-y-auto -mx-1 px-1 space-y-2 flex-1">
          {!options ? (
            <div className="py-10 flex justify-center"><div className="w-6 h-6 border-2 border-white/50 border-t-transparent rounded-full animate-spin" /></div>
          ) : options.length === 0 ? (
            <p className="text-sm text-white/50 py-6 text-center">Inga andra kommande tillfällen av den här kursen.</p>
          ) : options.map((o, i) => (
            <div key={o.id}>
              {(i === 0 || options[i - 1].sameDay !== o.sameDay) && (
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-white/50 mt-3 mb-1.5">{o.sameDay ? 'Samma dag' : 'Andra dagar'}</p>
              )}
              <button
                onClick={() => setPicked(o)}
                className={clsx('w-full flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition',
                  picked?.id === o.id ? 'border-emerald-400 bg-emerald-500/10 ring-1 ring-emerald-400' : 'border-white/10 hover:border-white/30')}
              >
                <span className="font-semibold">{day(o.startTime)} · {hm(o.startTime)}–{hm(o.endTime)}</span>
                <span className={clsx('text-sm shrink-0', full(o) ? 'text-amber-300' : 'text-white/60')}>
                  {full(o) ? 'Fullt' : `${o.seatLimit - o.booked} lediga`} · {o.booked}/{o.seatLimit}
                </span>
              </button>
            </div>
          ))}
        </div>

        {picked && full(picked) && <p className="text-sm text-amber-300 mt-3">Tillfället är fullt – eleven blir en extra plats ({picked.booked + 1}/{picked.seatLimit}).</p>}
        {p.email && <div className="mt-3"><Checkbox checked={notify} onChange={setNotify}>Skicka ny bekräftelse till eleven ({p.email})</Checkbox></div>}
        {error && <p className="text-sm text-red-400 mt-3">{error}</p>}
        <div className="flex gap-3 mt-4">
          <Button className="!h-12" onClick={onClose} disabled={busy}>Avbryt</Button>
          <Button variant="primary" className="flex-1 !h-12" onClick={move} disabled={busy || !picked}>
            {busy ? 'Flyttar…' : picked ? `Flytta till ${day(picked.startTime)} ${hm(picked.startTime)}` : 'Välj tillfälle'}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface StudentHit { id: number; name: string; personnummer: string; phone: string; email: string }

function AddStudent({ kursId, onAdded, isKombo }: { kursId: number; onAdded: () => Promise<void>; locale: string; isKombo: boolean }) {
  const [parts, setParts] = useState<ComboParts>('both');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<StudentHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [picked, setPicked] = useState<StudentHit | null>(null);
  const [creating, setCreating] = useState<NewStudent | null>(null);
  const [sendConfirmation, setSendConfirmation] = useState(true);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  /** Eleven har redan en bokning samma dag på samma kurs (annat pass) */
  const [sameDay, setSameDay] = useState<{ studentId: number; hits: SameDayHit[] } | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    setSearched(false);
    if (picked || creating || q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => {
      ctrl.current?.abort();
      ctrl.current = new AbortController();
      fetch(`/api/admin/students?status=all&q=${encodeURIComponent(q)}`, { signal: ctrl.current.signal })
        .then(r => r.json()).then(d => { setHits((d.students ?? []).slice(0, 8)); setSearched(true); }).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [q, picked, creating]);

  const reset = () => { setPicked(null); setCreating(null); setQ(''); setHits([]); setParts('both'); };

  const enroll = async (studentId: number, ignoreSameDay = false) => {
    const res = await fetch(`/api/admin/kurser/${kursId}/deltagare`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId, sendConfirmation, ignoreSameDay, ...(isKombo ? { comboParts: parts } : {}) }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      if (res.status === 409 && Array.isArray(d.sameDay) && d.sameDay.length) { setSameDay({ studentId, hits: d.sameDay }); return false; }
      setError(d.error ?? 'Något gick fel');
      return false;
    }
    return true;
  };

  // Flytta elevens befintliga bokning (med betalning) till den här kursen i stället för att boka igen
  const moveHere = async (hit: SameDayHit) => {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/admin/deltagare/${hit.bookingId}/flytta`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: kursId, notify: false }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { setSameDay(null); reset(); setInfo('Den befintliga bokningen flyttades hit – betalningen följde med.'); }
    else setError(d.error ?? 'Kunde inte flytta bokningen');
    setBusy(false);
    await onAdded();
  };
  const bookAnyway = async () => {
    if (!sameDay) return;
    setBusy(true);
    if (await enroll(sameDay.studentId, true)) { setSameDay(null); reset(); }
    setBusy(false);
    await onAdded();
  };

  const add = async () => {
    setBusy(true);
    setError('');
    setInfo('');
    let studentId = picked?.id;
    let existed = false;
    if (creating) {
      // Skapa eleven i elevregistret först. Finns personnumret redan anmäls den befintliga eleven.
      const res = await fetch('/api/admin/students', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creating),
      });
      const data = await res.json();
      if (res.ok) studentId = data.student.id;
      else if (res.status === 409 && data.existingId) {
        studentId = data.existingId;
        existed = true;
      } else { setError(data.error ?? 'Kunde inte skapa eleven'); setBusy(false); return; }
    }
    if (studentId && (await enroll(studentId))) {
      reset();
      if (existed) setInfo('Personnumret fanns redan i elevregistret – den sparade eleven anmäldes.');
    }
    setBusy(false);
    await onAdded();
  };

  const canSubmit = picked
    ? true
    : !!creating && !!creating.firstName.trim() && !!creating.lastName.trim() && !!creating.personnummer.trim();

  return (
    <div className="mt-5 -mx-5 sm:-mx-6 -mb-5 sm:-mb-6 px-5 sm:px-6 py-5 border-t border-white/5">
      <div className="flex items-center justify-between gap-3 mb-3">
        <p className="font-bold">{creating ? 'Ny elev' : 'Anmäl elev'}</p>
        {!picked && !creating && (
          <button onClick={() => { setError(''); setInfo(''); setCreating(prefillFromQuery(q)); }} className="text-sm font-semibold text-white/60 hover:text-white">
            + Ny elev
          </button>
        )}
      </div>

      {picked ? (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-[#26262a] border border-white/10 px-4 py-3">
          <div className="min-w-0">
            <p className="font-semibold truncate">{picked.name}</p>
            <p className="text-sm text-white/50 truncate">{[picked.personnummer, picked.phone].filter(Boolean).join(' · ')}</p>
          </div>
          <button onClick={() => setPicked(null)} className="text-sm text-white/50 hover:text-white shrink-0">Byt</button>
        </div>
      ) : creating ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <SmallInput placeholder="Förnamn *" value={creating.firstName} onChange={v => setCreating({ ...creating, firstName: v })} autoFocus />
            <SmallInput placeholder="Efternamn *" value={creating.lastName} onChange={v => setCreating({ ...creating, lastName: v })} />
            <SmallInput placeholder="Personnummer * (ÅÅÅÅMMDD-XXXX)" value={creating.personnummer} onChange={v => setCreating({ ...creating, personnummer: v })} className="col-span-2 font-mono" inputMode="numeric" />
            <SmallInput placeholder="Telefon" type="tel" value={creating.phone} onChange={v => setCreating({ ...creating, phone: v })} />
            <SmallInput placeholder="E-post" type="email" value={creating.email} onChange={v => setCreating({ ...creating, email: v })} />
          </div>
          <p className="text-xs text-white/50">Eleven sparas i elevregistret och anmäls till kursen. Fler uppgifter kan fyllas i senare under Elever.</p>
          <button onClick={() => { setCreating(null); setError(''); }} className="text-sm text-white/50 hover:text-white">← Tillbaka till sökning</button>
        </div>
      ) : (
        <div className="relative">
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Sök elev – namn, personnummer, telefon eller e-post"
            className="w-full h-12 px-4 rounded-xl bg-[#26262a] border border-white/10 text-white placeholder-white/30 focus:outline-none focus:border-white/40"
          />
          {hits.length > 0 && (
            <div className="absolute z-10 left-0 right-0 mt-1 rounded-xl bg-[#2a2a2f] border border-white/10 shadow-2xl overflow-hidden">
              {hits.map(h => (
                <button key={h.id} onClick={() => { setPicked(h); setHits([]); }} className="w-full text-left px-4 py-2.5 hover:bg-white/5">
                  <p className="font-semibold text-sm">{h.name}</p>
                  <p className="text-xs text-white/50">{[h.personnummer, h.phone].filter(Boolean).join(' · ')}</p>
                </button>
              ))}
              <button onClick={() => setCreating(prefillFromQuery(q))} className="w-full text-left px-4 py-2.5 text-sm text-white/60 hover:bg-white/5 border-t border-white/5">
                + Skapa ny elev
              </button>
            </div>
          )}
          {searched && hits.length === 0 && (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-white/5 px-4 py-3">
              <p className="text-sm text-white/60">Ingen elev hittades för &quot;{q.trim()}&quot;.</p>
              <Button className="!h-9 shrink-0" onClick={() => setCreating(prefillFromQuery(q))}>+ Skapa ny elev</Button>
            </div>
          )}
        </div>
      )}

      {(picked || creating) && (
        <div className="mt-3 space-y-3">
          {isKombo && (
            <div className="flex p-1 rounded-xl bg-[#26262a] sm:max-w-md" role="radiogroup" aria-label="Delar">
              {COMBO_PARTS.map(c => (
                <button key={c} role="radio" aria-checked={parts === c} onClick={() => setParts(c)} className={clsx('flex-1 h-9 rounded-lg text-sm font-semibold', parts === c ? 'bg-white/15 text-white' : 'text-white/50 hover:text-white')}>
                  {COMBO_PARTS_LABEL[c]}
                </button>
              ))}
            </div>
          )}
          <Checkbox checked={sendConfirmation} onChange={setSendConfirmation}>Skicka bokningsbekräftelse via e-post</Checkbox>
        </div>
      )}
      {sameDay && (
        <div className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4">
          <p className="font-semibold text-amber-200">⚠️ Eleven har redan en bokning samma dag</p>
          <p className="text-sm text-white/60 mt-1">Flytta den hit i stället för att boka igen – då följer betalningen med och eleven räknas inte två gånger.</p>
          <ul className="mt-3 space-y-2">
            {sameDay.hits.map(h => (
              <li key={h.bookingId} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex-1 min-w-[200px]">{h.text}</span>
                {h.canMove
                  ? <Button variant="primary" className="!h-9" onClick={() => moveHere(h)} disabled={busy}>Flytta hit</Button>
                  : <span className="text-white/50">Kan inte flyttas (incheckad eller fakturerad)</span>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 mt-3">
            <Button className="!h-9" onClick={bookAnyway} disabled={busy}>Boka ändå (ny bokning)</Button>
            <Button className="!h-9" onClick={() => setSameDay(null)} disabled={busy}>Avbryt</Button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-400 mt-3">{error}</p>}
      {info && <p className="text-sm text-sky-300 mt-3">{info}</p>}
      <Button variant="primary" className="mt-4" onClick={add} disabled={!canSubmit || busy}>
        {busy ? 'Anmäler…' : creating ? 'Skapa och anmäl' : 'Anmäl elev'}
      </Button>
    </div>
  );
}

interface NewStudent { firstName: string; lastName: string; personnummer: string; phone: string; email: string }

/** Lägger det man sökte på i rätt fält: e-post, personnummer, telefon eller namn. */
function prefillFromQuery(raw: string): NewStudent {
  const q = raw.trim();
  const empty: NewStudent = { firstName: '', lastName: '', personnummer: '', phone: '', email: '' };
  if (!q) return empty;
  if (q.includes('@')) return { ...empty, email: q };
  if (/^[\d\s+-]+$/.test(q)) {
    // ÅÅMMDD-XXXX / ÅÅÅÅMMDD-XXXX är personnummer; annars är 07… och +46… telefonnummer
    const looksLikePnr = /^\d{6}(\d{2})?[-+]\d{4}$/.test(q) || (!!normalizePersonnummer(q) && !q.startsWith('0') && !q.startsWith('+'));
    return looksLikePnr ? { ...empty, personnummer: q } : { ...empty, phone: q };
  }
  const [first, ...rest] = q.split(/\s+/);
  return { ...empty, firstName: first, lastName: rest.join(' ') };
}

function SmallInput({ value, onChange, className, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (v: string) => void }) {
  return (
    <input
      {...props}
      value={value}
      onChange={e => onChange(e.target.value)}
      className={clsx('w-full h-11 px-3.5 rounded-xl bg-[#26262a] border border-white/10 text-white placeholder-white/30 focus:outline-none focus:border-white/40', className)}
    />
  );
}

interface Reservation {
  schoolUserId: number;
  name: string;
  email: string;
  seats: number;
  used: number;
  meetingPlace: string;
  fillBy: string | null;
  message: string;
  notifiedAt: string | null;
  releasedAt: string | null;
}

/** Platser reserverade åt trafikskolor: lägg till, ändra och ta bort. */
function ReservationsCard({ kurs, participants, onChange }: { kurs: Kurs; participants: Participant[]; onChange: () => Promise<void> }) {
  const { schools, places, addSchool } = useReservationData();
  const courseDate = new Date(kurs.startTime).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
  const [editing, setEditing] = useState<{ draft: ReservationDraft; isNew: boolean } | null>(null);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reservations = kurs.schoolAllocations;
  const reserved = reservations.reduce((s, r) => s + r.seats, 0);
  const publicBooked = participants.filter(p => p.status !== 'Canceled' && !p.schoolName).length;
  const freePublic = Math.max(0, kurs.seatLimit - reserved - publicBooked);
  const ymd = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

  const startEdit = (r: Reservation | null) => {
    setError('');
    setNotify(true);
    setEditing(r
      ? {
          isNew: false,
          draft: {
            key: String(r.schoolUserId), schoolUserId: String(r.schoolUserId), seats: String(r.seats),
            fillBy: r.fillBy ? ymd(r.fillBy) : '', fillByAuto: false, meetingPlace: r.meetingPlace, message: r.message,
          },
        }
      : { isNew: true, draft: newReservation(courseDate) });
  };

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError('');
    const res = await fetch(`/api/admin/kurser/${kurs.id}/reservationer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...reservationPayload(editing.draft), notify }),
    });
    setBusy(false);
    if (!res.ok) { setError((await res.json()).error ?? 'Kunde inte spara'); return; }
    setEditing(null);
    await onChange();
  };

  const remove = async (r: Reservation) => {
    if (!confirm(`Ta bort reservationen för ${r.name}? De ${r.seats} platserna blir publika igen.`)) return;
    const res = await fetch(`/api/admin/kurser/${kurs.id}/reservationer?schoolUserId=${r.schoolUserId}`, { method: 'DELETE' });
    if (!res.ok) { alert((await res.json()).error ?? 'Kunde inte ta bort'); return; }
    await onChange();
  };

  const editedSchool = editing ? reservations.find(r => String(r.schoolUserId) === editing.draft.schoolUserId) : undefined;
  const maxSeats = Math.max(1, kurs.seatLimit - (reserved - (editedSchool?.seats ?? 0)) - publicBooked);

  return (
    <Card title="Trafikskolor">
      <p className="text-sm text-white/60 mb-4">
        {kurs.seatLimit} platser: <strong className="text-white">{reserved} reserverade</strong> · {publicBooked} bokade av elever · <strong className="text-white">{freePublic} lediga publika</strong>
      </p>

      {reservations.length > 0 && (
        <div className="space-y-3 mb-4">
          {reservations.map(r => (editing && !editing.isNew && editing.draft.schoolUserId === String(r.schoolUserId) ? null : (
            <div key={r.schoolUserId} className="rounded-2xl bg-white/5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold truncate">{r.name}</p>
                  <p className="text-sm text-white/60">
                    {r.used} av {r.seats} platser fyllda
                    {r.releasedAt
                      ? ` · outnyttjade släpptes ${formatDate(r.releasedAt, { day: 'numeric', month: 'short' })}`
                      : r.fillBy ? ` · fyll senast ${formatDate(r.fillBy, { day: 'numeric', month: 'short' })}` : ' · ingen sista dag'}
                  </p>
                </div>
                {r.releasedAt ? <Badge>Släppt</Badge> : r.used >= r.seats ? <Badge tone="green">Fullt</Badge> : null}
              </div>
              <div className="h-1.5 rounded-full bg-white/10 mt-3 overflow-hidden">
                <div className="h-full bg-sky-400 rounded-full" style={{ width: `${r.seats ? Math.min(100, (r.used / r.seats) * 100) : 0}%` }} />
              </div>
              <p className="text-sm text-white/60 mt-3">📍 {r.meetingPlace || 'Kursens mötesplats'}</p>
              {r.message && <p className="text-sm text-white/60 mt-1 whitespace-pre-wrap">💬 {r.message}</p>}
              <p className="text-xs text-white/40 mt-1">{r.notifiedAt ? `Mejlat ${formatDate(r.notifiedAt, { day: 'numeric', month: 'short' })} till ${r.email}` : 'Inget mejl skickat'}</p>
              <div className="flex gap-2 mt-3">
                <Button className="!h-9" onClick={() => startEdit(r)} disabled={!!editing}>Ändra</Button>
                <Button variant="danger" className="!h-9" onClick={() => remove(r)} disabled={!!editing}>Ta bort</Button>
              </div>
            </div>
          )))}
        </div>
      )}

      {editing ? (
        <div className="rounded-2xl border border-white/10 p-4">
          <p className="font-bold mb-4">{editing.isNew ? 'Reservera platser åt en trafikskola' : `Ändra reservation – ${editedSchool?.name ?? ''}`}</p>
          <ReservationFields
            value={editing.draft}
            onChange={draft => setEditing({ ...editing, draft })}
            schools={schools}
            places={places}
            onSchoolCreated={addSchool}
            maxSeats={maxSeats}
            takenSchoolIds={editing.isNew ? reservations.map(r => String(r.schoolUserId)) : []}
            lockSchool={!editing.isNew}
          />
          <div className="mt-4">
            <Checkbox checked={notify} onChange={setNotify}>{editing.isNew ? 'Mejla skolan om platserna' : 'Mejla skolan om de får fler platser'}</Checkbox>
          </div>
          {error && <p className="text-sm text-red-400 mt-3">{error}</p>}
          <div className="flex gap-2 mt-4">
            <Button onClick={() => setEditing(null)} disabled={busy}>Avbryt</Button>
            <Button variant="primary" className="flex-1" onClick={save} disabled={busy || !editing.draft.schoolUserId}>
              {busy ? 'Sparar…' : editing.isNew ? 'Reservera' : 'Spara'}
            </Button>
          </div>
          {editing.isNew && <p className="text-xs text-white/50 mt-3">Skolan får ett mejl och ser platserna direkt. De som inte fyllts släpps automatiskt efter &quot;fyll senast&quot;.</p>}
        </div>
      ) : (
        kurs.status !== 'canceled' && (
          <button
            type="button"
            onClick={() => startEdit(null)}
            disabled={freePublic === 0}
            className="w-full h-11 rounded-full border border-dashed border-white/20 text-sm font-semibold text-white/70 hover:text-white hover:border-white/40 disabled:opacity-40"
          >
            {freePublic === 0 ? 'Inga lediga platser att reservera' : '+ Reservera platser åt en trafikskola'}
          </button>
        )
      )}
    </Card>
  );
}
