'use client';

import { useEffect, useState } from 'react';
import type { Timesheet } from '@/lib/timrapport';

/** Utskriftsvänlig timrapport – spara som PDF via webbläsarens utskrift. ?month=2026-11 */
export default function TimrapportPage({ params }: { params: { id: string } }) {
  const [data, setData] = useState<Timesheet | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const month = new URLSearchParams(window.location.search).get('month') ?? '';
    fetch(`/api/admin/personal/${params.id}/timrapport?month=${encodeURIComponent(month)}`)
      .then(async r => {
        const d = await r.json().catch(() => ({}));
        if (r.ok) setData(d); else setError(d.error ?? 'Du måste vara inloggad som ägare.');
      });
  }, [params.id]);

  useEffect(() => {
    if (data) setTimeout(() => window.print(), 300);
  }, [data]);

  if (error) return <p className="p-8">{error}</p>;
  if (!data) return <p className="p-8">Laddar…</p>;

  const num = (n: number) => n.toLocaleString('sv-SE', { maximumFractionDigits: 2 });
  const cell = 'border border-black px-2 py-[3px]';

  return (
    <div className="min-h-screen bg-white text-black p-8 print:p-0 text-[12px]">
      <style>{'@page { size: A4; margin: 12mm; }'}</style>
      <div className="flex items-start justify-between mb-4">
        <div>
          <h1 className="text-xl font-bold">Timrapport – {data.name}</h1>
          <p className="mt-0.5">{data.monthLabel} · Uppsala Halkbana</p>
        </div>
        <button onClick={() => window.print()} className="print:hidden h-9 px-4 rounded-full bg-black text-white text-sm font-semibold">Skriv ut / spara PDF</button>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-[#bdd7ee] font-bold text-center">
            <th className={cell}>Datum</th>
            <th className={cell}>Dag</th>
            <th className={cell}>Tider</th>
            <th className={cell}>Timmar</th>
          </tr>
        </thead>
        <tbody>
          {data.days.map(d => (
            <tr key={d.date} className="text-center">
              <td className={`${cell} ${d.weekend ? 'font-bold' : ''}`}>{d.date}</td>
              <td className={`${cell} ${d.weekend ? 'font-bold' : ''}`}>{d.weekday}</td>
              <td className={`${cell} text-left`}>{d.times.join(', ')}</td>
              <td className={cell}>{num(d.hours)}</td>
            </tr>
          ))}
          <tr className="bg-[#bdd7ee] font-bold text-center">
            <td className={cell} colSpan={3}>Totalt</td>
            <td className={cell}>{num(data.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
