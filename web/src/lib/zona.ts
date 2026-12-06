// La zona horaria con la que se leen las horas y se cortan los días (rediseño de noviembre, D3/TZ-1).
// La del navegador, salvo que la persona fije otra en Ajustes. Se guarda en este navegador: es cómo
// quiere VER las horas en este aparato, no un dato de la cuenta.
import { zonaDelNavegador } from './explorador';

export const CLAVE_ZONA = 'predictor.zona';

/** ¿Es una zona IANA que este navegador entiende? */
export function zonaValida(z: string | null | undefined): z is string {
  if (!z) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: z });
    return true;
  } catch {
    return false;
  }
}

export function leerZona(): string {
  try {
    const z = localStorage.getItem(CLAVE_ZONA);
    if (zonaValida(z)) return z;
  } catch {
    // Sin almacenamiento: la del navegador.
  }
  return zonaDelNavegador();
}

/** null vuelve a la del navegador. */
export function guardarZona(z: string | null): void {
  try {
    if (z && zonaValida(z)) localStorage.setItem(CLAVE_ZONA, z);
    else localStorage.removeItem(CLAVE_ZONA);
  } catch {
    // No poder recordarla no impide usarla ahora.
  }
}

/**
 * Un DÍA de calendario (no un instante) como fecha local a medianoche, para formatearlo sin que la
 * zona lo mueva (G1). Acepta «2026-11-20», «20261120» y la medianoche UTC con que el servidor manda
 * los días («2026-11-20T00:00:00.000Z»): formateada como instante, al oeste de UTC salía el 19.
 * null si no es un día válido o lleva otra hora (eso es un instante: `formatearInstante`).
 */
export function diaDeCalendario(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(s.trim());
  if (!m) return null;
  const [a, me, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(a, me - 1, d);
  return f.getFullYear() === a && f.getMonth() === me - 1 && f.getDate() === d ? f : null;
}

/**
 * Un instante formateado en la zona elegida (G1 de la revisión del PR 17: la zona vale en toda la
 * app, no solo en Partidos). Una fecha que no se entiende sale «—» (no «Invalid Date» ni una
 * excepción); una zona que el navegador no entiende cae a la del navegador.
 */
export function formatearInstante(iso: string | Date, locale: string, opciones: Intl.DateTimeFormatOptions, zona: string = leerZona()): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  const z = zonaValida(zona) ? zona : zonaDelNavegador();
  try {
    return new Intl.DateTimeFormat(locale, { ...opciones, timeZone: opciones.timeZone ?? z }).format(d);
  } catch {
    return new Intl.DateTimeFormat(locale, opciones).format(d);
  }
}

/** La hora de pared de un instante en una zona, como «AAAA-MM-DDTHH:mm» (lo que lleva un `datetime-local`). */
export function horaLocalDe(iso: string | null | undefined, zona: string = leerZona()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const z = zonaValida(zona) ? zona : zonaDelNavegador();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * El instante (ISO en UTC) de una hora de pared «AAAA-MM-DDTHH:mm» en una zona (propuesta 7 del 30-nov:
 * la hora del partido de una apuesta se escribe en la zona elegida, no en la del servidor). null si no se
 * entiende o si esa hora no existe en la zona (el salto de primavera).
 */
export function instanteDeHoraLocal(valor: string, zona: string = leerZona()): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(valor.trim());
  if (!m) return null;
  const [a, me, d, h, mi] = m.slice(1).map(Number);
  const pared = Date.UTC(a, me - 1, d, h, mi);
  const comprobada = new Date(pared);
  if (comprobada.getUTCMonth() !== me - 1 || comprobada.getUTCDate() !== d || h > 23 || mi > 59) return null;
  const z = zonaValida(zona) ? zona : zonaDelNavegador();
  // Dos pasadas: el desfase de la zona en la hora supuesta y, si con él cambia (horario de verano), otra vez.
  let t = pared;
  for (let i = 0; i < 2; i++) {
    const enZona = horaLocalDe(new Date(t).toISOString(), z);
    const [ya, yme, yd, yh, ymi] = enZona.split(/[-T:]/).map(Number);
    t += pared - Date.UTC(ya, yme - 1, yd, yh, ymi);
  }
  return horaLocalDe(new Date(t).toISOString(), z) === valor.trim() ? new Date(t).toISOString() : null;
}
