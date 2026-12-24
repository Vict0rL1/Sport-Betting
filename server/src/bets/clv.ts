// CLV de las apuestas PROPIAS (Fase 5.16), cuando hay snapshot que casar. La apuesta del
// registro personal no lleva id del proveedor: se busca el evento por los nombres de los
// equipos y la selección por su texto. Si no casa, se dice «sin cierre» y punto.

import { getDb } from '../db.ts';
import { closingLine, selectionsOf } from '../odds/snapshots.ts';
import type { Bet } from '../bets.ts';

export interface ClvPropio {
  id: number;
  clv: number | null;
  cierre: number | null;
  casas: number | null;
  eventId: string | null;
  seleccion: string | null;
  motivo: string | null;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function clvDeApuesta(b: Bet, ahora: Date = new Date()): ClvPropio {
  const base: ClvPropio = { id: b.id, clv: null, cierre: null, casas: null, eventId: null, seleccion: null, motivo: null };
  if (b.market !== 'moneyline') return { ...base, motivo: 'solo se mide en el ganador (h2h)' };
  const partes = b.event.split(/\s+(?:vs\.?|@|-|–)\s+/i).map(norm);
  if (partes.length !== 2) return { ...base, motivo: 'no se reconocen los dos equipos en el evento' };
  const ev = getDb()
    .prepare(
      // Los eventos salen de las observaciones (una fila por descarga) y los nombres, de sus precios por el
      // índice del evento: recorrer los precios por hora de inicio eran 1,9 millones de filas y 2 s (24-dic).
      `SELECT o.event_id, s.home_team, s.away_team, o.commence_time
         FROM (SELECT event_id, commence_time, MAX(id) FROM odds_event_observations WHERE commence_time BETWEEN ? AND ? GROUP BY +event_id) o
         JOIN odds_snapshots s ON s.id = (
           SELECT x.id FROM odds_snapshots x WHERE x.event_id = o.event_id AND x.market = 'h2h' AND x.home_team IS NOT NULL LIMIT 1)
        ORDER BY o.commence_time`,
    )
    // El partido empieza el día de la apuesta o en los tres siguientes (se apuesta con antelación).
    .all(`${b.placed_on}T00:00:00Z`, new Date(Date.parse(`${b.placed_on}T00:00:00Z`) + 4 * 86_400_000).toISOString()) as { event_id: string; home_team: string; away_team: string; commence_time: string }[];
  const delCruce = ev.filter((e) => {
    const h = norm(e.home_team);
    const a = norm(e.away_team);
    return partes.every((p) => h.includes(p) || p.includes(h) || a.includes(p) || p.includes(a));
  });
  if (!delCruce.length) return { ...base, motivo: 'sin snapshot de cuotas para ese partido en esa fecha' };
  // Una serie repite el mismo cruce cada día (24-dic): vale el de la hora de la apuesta; sin hora, no se adivina.
  const suya = b.commence_time ? Date.parse(b.commence_time) : NaN;
  const lejos = (e: { commence_time: string }) => Math.abs(Date.parse(e.commence_time) - suya);
  // El más cercano, no el primero: en una doble jornada los dos caben en las seis horas (revisión quant).
  const hit = Number.isFinite(suya) ? [...delCruce].sort((x, y) => lejos(x) - lejos(y)).find((e) => lejos(e) <= 6 * 3_600_000) : delCruce.length === 1 ? delCruce[0] : undefined;
  if (!hit) return { ...base, motivo: Number.isFinite(suya) ? 'sin snapshot de cuotas para el partido de esa hora' : 'hay más de un partido de esos equipos en esos días y la apuesta no guarda la hora' };
  if (Date.parse(hit.commence_time) > ahora.getTime()) return { ...base, eventId: hit.event_id, motivo: 'el partido no ha empezado: todavía no hay cierre' };
  const sels = selectionsOf(hit.event_id, 'h2h');
  const sel = norm(b.selection);
  const seleccion = sels.find((s) => norm(s) === sel) ?? sels.find((s) => norm(s).includes(sel) || sel.includes(norm(s))) ?? null;
  if (!seleccion) return { ...base, eventId: hit.event_id, motivo: 'la selección no casa con ninguna del mercado' };
  const cierre = closingLine(hit.event_id, 'h2h', seleccion, hit.commence_time);
  if (!cierre) return { ...base, eventId: hit.event_id, seleccion, motivo: 'sin observación de cierre' };
  // Solo se puede comparar si se apuntó antes del partido: apuntada después (o importada), `created_at` no es la hora de apostar.
  const apuntada = Date.parse(b.created_at);
  if (apuntada < Date.parse(hit.commence_time) && Date.parse(cierre.at) <= apuntada) return { ...base, eventId: hit.event_id, seleccion, motivo: 'no hay ningún precio posterior a la apuesta' };
  return { id: b.id, clv: b.odds / cierre.consensus - 1, cierre: cierre.consensus, casas: cierre.books, eventId: hit.event_id, seleccion, motivo: null };
}
