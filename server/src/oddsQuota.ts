// The Odds API quota: how much is left, and refusing to spend what isn't there.
//
// ===========================================================================
// WHY THIS FILE EXISTS
// ===========================================================================
// The free plan is 500 requests a month, and this app burned through it in two
// and a half days. The arithmetic, which nothing in the code was doing:
//
//   The Odds API charges 1 credit PER MARKET PER REGION on every /odds call.
//   A single call asking for h2h,spreads,totals across eu,uk is 3 × 2 = SIX
//   credits, not one. The /sports listing is free.
//
// Per auto-refresh cycle, before this file:
//
//   tennis        ~4 active tournaments × 1 market × 2 regions =  8
//   basketball     7 leagues            × 1        × 2         = 14
//   football      13 leagues            × 1        × 2         = 26
//                                                          ──────
//                                                              48 credits
//
//   × 4 cycles a day (the 6-hour default) × 30 days      = 5,760 a month
//
// Against a 500 quota. Changing the API key buys another two days and then the
// same thing happens, which is why the fix is here and not in the .env.
//
// ===========================================================================
// WHAT CHANGED
// ===========================================================================
//   1. ONE REGION by default instead of two. `eu,uk` doubled the price of every
//      single call for a second opinion on the same prices. Halves everything.
//   2. The quota is READ and REMEMBERED. Every response carries
//      x-requests-remaining and x-requests-used; those are now stored, shown in
//      the app, and checked before spending.
//   3. A RESERVE. Below it, requests are refused rather than attempted, so the
//      last few credits stay available for a refresh you actually asked for
//      instead of being eaten by a background timer at 4am.
//   4. The /sports listing is fetched ONCE and shared. It is free, but five
//      sports were each making their own call every cycle.
//
// After: one region, active leagues only, a 12-hour default — about 8 credits a
// cycle, twice a day, ~480 a month. Inside the free plan, with the reserve as
// the backstop if a month runs long.

import { classifyFailure, OddsApiError, ODDS_API_BASE, senalDeTiempo, sinClave } from './oddsApi.ts';
import { getMeta, setMeta } from './db.ts';
import { env } from './config.ts';
import { anotarCuotas } from './odds/metricas.ts';

// Una sola URL del proveedor, en oddsApi.ts. Se reexporta por compatibilidad.
export { ODDS_API_BASE };

/**
 * Credits held back for the ↻ button.
 *
 * A background timer that spends the last credit means the refresh a person
 * actually asked for is the one that fails. Manual refreshes may dip into the
 * reserve; automatic ones may not.
 */
const RESERVE_FLOOR = 25;
const RESERVE_SHARE = 0.02;

/**
 * Credits held back for the ↻ button, as a share of the plan.
 *
 * A background timer that spends the last credit means the refresh a person
 * actually asked for is the one that fails. Manual refreshes may dip into the
 * reserve; automatic ones may not.
 *
 * It scales because it has to: 25 credits was a meaningful cushion on the 500
 * free plan and is less than one refresh cycle on a 20,000 one. Two per cent —
 * 25 on the free plan, 400 on 20,000 — keeps it worth roughly the same number of
 * manual refreshes on any plan.
 */
export function quotaReserve(): number {
  const total = planTotal();
  if (total == null) return RESERVE_FLOOR;
  return Math.max(RESERVE_FLOOR, Math.round(total * RESERVE_SHARE));
}

const KEY_REMAINING = 'odds:requestsRemaining';
const KEY_USED = 'odds:requestsUsed';
const KEY_CHECKED = 'odds:quotaCheckedAt';
/** Largest remaining+used ever seen — i.e. the size of the plan. */
const KEY_PLAN = 'odds:planTotal';
/** Credits the last completed auto-refresh cycle spent. */
const KEY_CYCLE = 'odds:lastCycleCredits';
/** Set when a key is rejected, so the UI can say WHY rather than "0 partidos". */
const KEY_ERROR = 'odds:lastError';

export interface OddsQuota {
  remaining: number | null;
  used: number | null;
  checkedAt: string | null;
  /** The message from the last refusal or rejected key, if any. */
  lastError: string | null;
}

export function getQuota(): OddsQuota {
  const num = (k: string) => {
    const v = getMeta(k);
    const n = v == null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    remaining: num(KEY_REMAINING),
    used: num(KEY_USED),
    checkedAt: getMeta(KEY_CHECKED),
    lastError: getMeta(KEY_ERROR),
  };
}

/**
 * Record what the API just told us about the quota.
 *
 * These headers come back on every /odds response, including failed ones, so
 * this is the cheapest possible way to know where we stand — no extra request.
 */
export function recordQuota(res: Response): void {
  const remaining = res.headers.get('x-requests-remaining');
  const used = res.headers.get('x-requests-used');
  // El `used` del proveedor cae a MENOS DE LA MITAD: el plan se renovó (sea el día que sea). Lo gastado
  // «al usar» antes de la renovación ya no es de este periodo (quant-reviewer, 6-dic). Una bajada pequeña
  // es solo un orden distinto de llegada (el cierre, ↻ y npm run odds piden a la vez), no una renovación.
  const usadoAntes = getQuota().used;
  // Va al libro mayor: si otro proceso lo tiene ocupado, no se borra la cuenta (se equivoca hacia gastar
  // menos) antes que tirar una respuesta ya pagada y volver a pagarla (data-guardian, 6-dic).
  if (used != null && usadoAntes != null && Number(used) < usadoAntes / 2) {
    try {
      setMeta(KEY_USO_MES, JSON.stringify({ mes: mesUtc(new Date()), creditos: 0 }));
    } catch {
      // se reintenta en la próxima renovación vista; mientras, «al usar» cuenta de más
    }
  }
  if (remaining != null) setMeta(KEY_REMAINING, remaining);
  if (used != null) setMeta(KEY_USED, used);
  if (remaining != null || used != null) setMeta(KEY_CHECKED, new Date().toISOString());

  // LEARN THE SIZE OF THE PLAN instead of being told it.
  //
  // remaining + used is the plan's monthly allowance, and it arrives free on
  // every response. Nothing else in the app has to be configured when the plan
  // changes — going from 500 to 20,000 credits is noticed on the first call, and
  // the reserve and the refresh interval follow from it.
  //
  // The maximum is kept rather than the latest: mid-month the two numbers still
  // add up to the plan, but a reset can be observed between two responses and a
  // momentary low reading should not shrink the plan permanently.
  const r = Number(remaining);
  const u = Number(used);
  if (Number.isFinite(r) && Number.isFinite(u)) {
    const total = r + u;
    const known = planTotal();
    if (total > 0 && (known == null || total > known)) setMeta(KEY_PLAN, String(total));
  }
}

/** The plan's monthly credit allowance, learned from the response headers. */
export function planTotal(): number | null {
  const v = Number(getMeta(KEY_PLAN));
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Remember what a full refresh cycle cost, so the interval can be derived. */
export function recordCycleSpend(credits: number): void {
  if (credits > 0) setMeta(KEY_CYCLE, String(credits));
}

export function lastCycleCredits(): number | null {
  const v = Number(getMeta(KEY_CYCLE));
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Target share of the plan to spend on automatic refreshes.
 *
 * The rest absorbs what a straight-line estimate cannot see coming: leagues
 * arriving in season (thirteen football leagues are configured and maybe five
 * play in any given week), and manual refreshes.
 */
const AUTO_BUDGET_SHARE = 0.6;

/** Half an hour. These markets do not move fast enough to justify closer. */
const MIN_REFRESH_MINUTES = 30;
/**
 * A week.
 *
 * It has to be longer than a day, and that is not hypothetical: on the 500-credit
 * free plan a 34-credit cycle can only run about nine times a month, so the
 * honest interval is roughly every three days. Clamping at 24 h instead made the
 * arithmetic recommend 1,020 credits a month against a 500 plan — 204% of it —
 * and quietly handed the job of not overspending to the pace guard, which is a
 * backstop and should not be load-bearing.
 */
const MAX_REFRESH_MINUTES = 10_080;

/**
 * How often to refresh, derived from the plan rather than guessed.
 *
 * A hardcoded interval is wrong the moment the plan or the number of leagues
 * changes — the same failure as any constant that describes something else. This
 * divides the month's automatic budget by what a cycle actually costs, measured
 * on the last cycle:
 *
 *     cycles a month = plan × 0.6 / credits per cycle
 *     minutes apart  = 43,200 / cycles a month
 *
 * With 34 credits a cycle: the 500 free plan lands on ~24 h, a 20,000 plan on
 * ~1 h. Returns null until a cycle has been measured, so the caller keeps its
 * configured default for the first run.
 */
export function recommendedRefreshMinutes(): number | null {
  const total = planTotal();
  const perCycle = lastCycleCredits();
  if (total == null || perCycle == null) return null;
  const cyclesPerMonth = (total * AUTO_BUDGET_SHARE) / perCycle;
  if (!Number.isFinite(cyclesPerMonth) || cyclesPerMonth <= 0) return null;
  const minutes = Math.round(43_200 / cyclesPerMonth);
  return Math.min(MAX_REFRESH_MINUTES, Math.max(MIN_REFRESH_MINUTES, minutes));
}

/**
 * Are we ahead of a straight-line burn for the month?
 *
 * The interval above sets the pace; this is the backstop for when reality
 * disagrees with it — a dozen leagues coming into season at once, or a day of
 * enthusiastic manual refreshing. Automatic spending stops until the calendar
 * catches up; manual refreshes are never blocked by it.
 *
 * The plan's reset date is not published, so this assumes the calendar month.
 * If the real reset falls mid-month the guard is merely conservative early and
 * relaxes afterwards, which is the right way round to be wrong.
 */
/** ¿La lectura del cupo es de este mes (UTC)? Una de otro mes no dice nada del plan renovado. */
function lecturaDeEsteMes(checkedAt: string | null, now: Date): boolean {
  const leida = checkedAt ? new Date(checkedAt) : null;
  return !!leida && !Number.isNaN(leida.getTime()) && leida.getUTCFullYear() === now.getUTCFullYear() && leida.getUTCMonth() === now.getUTCMonth();
}

export function withinMonthlyPace(credits: number, now = new Date()): { ok: true } | { ok: false; reason: string } {
  const total = planTotal();
  const { used, checkedAt } = getQuota();
  if (total == null || used == null) return { ok: true };
  // UNA LECTURA DE OTRO MES NO DICE NADA DE ESTE (6-dic). El plan se renueva a primeros de mes
  // (supuesto: mes natural, en UTC; ver la nota de arriba). Con el fondo frenado, solo el listado
  // gratuito vuelve a leer el cupo; si un día no trajera las cabeceras, un `used` de noviembre frenaría
  // diciembre. De otro mes, se trata como desconocida y la primera petición trae la de verdad.
  if (!lecturaDeEsteMes(checkedAt, now)) return { ok: true };
  // Lo gastado «al usar» va APARTE de esta línea (quant-reviewer, 6-dic): contaba en `used` y echaba
  // al fondo y al cierre de las apuestas de papel crédito a crédito.
  const usado = Math.max(0, used - gastoUsoMes(now));

  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  // +1 so the first day of the month has a day's worth of budget, not zero.
  const elapsed = Math.min(daysInMonth, now.getDate());
  const allowedSoFar = (total * AUTO_BUDGET_SHARE * elapsed) / daysInMonth;

  if (usado + credits > allowedSoFar) {
    return {
      ok: false,
      reason:
        `ritmo mensual: llevas ${usado} de las ${Math.round(allowedSoFar)} peticiones que tocan a día ` +
        `${elapsed} de ${daysInMonth} (presupuesto automático ${Math.round(total * AUTO_BUDGET_SHARE)} de ${total}). ` +
        'Las actualizaciones manuales siguen disponibles.',
    };
  }
  return { ok: true };
}

export function setOddsError(message: string | null): void {
  setMeta(KEY_ERROR, message ?? '');
}

/** How many credits a call for these markets costs, given the configured regions. */
export function creditCost(markets: string): number {
  const m = markets.split(',').filter(Boolean).length || 1;
  const r = env.oddsRegions.split(',').filter(Boolean).length || 1;
  return m * r;
}

/**
 * May we spend this many credits?
 *
 * `manual` marks a refresh a person clicked, which is allowed into the reserve.
 * Returns a reason when the answer is no, so callers can log something useful
 * instead of failing silently.
 */
/**
 * El freno de presupuesto, cuando salta, tiene que DOLER — no devolver una lista vacía.
 *
 * ===========================================================================
 * «NO PREGUNTÉ» NO ES «PREGUNTÉ Y NO HABÍA NADA»
 * ===========================================================================
 * Las cuatro ingestas hacían esto:
 *
 *     const allowed = canSpend(creditCost('h2h'));
 *     if (!allowed.ok) { console.warn(...); return []; }
 *
 * Esa lista vacía es indistinguible de «el proveedor contestó y no había ni un partido
 * con precio». Y como el contador de causas sube a `sin_eventos` en cuanto se reconoce
 * una liga, la app acababa diciendo, con toda seguridad:
 *
 *     No hay ningún partido con precio publicado. NO es un fallo:
 *     entre jornadas y entre torneos es lo normal. Vuelve a probar en unos días.
 *
 * …con 14.800 peticiones en el plan, la clave funcionando, y la Premier y la MLB en
 * plena temporada. El consejo era «espera», y esperar no lo arregla: al día siguiente
 * el freno vuelve a saltar igual. Un freno PROPIO jamás puede presentarse como una
 * condición del mundo exterior.
 *
 * Por eso lanza en vez de devolver vacío: quien llame tiene que decidir qué hacer, y no
 * puede confundirlo con el caso normal por descuido.
 */
/** Qué freno saltó: cada uno pide algo distinto (quant-reviewer, 6-dic). */
export type Freno = 'ritmo' | 'reserva' | 'tope_uso';

export class OddsBudgetSkip extends Error {
  constructor(
    reason: string,
    public readonly freno: Freno = 'ritmo',
  ) {
    super(reason);
    this.name = 'OddsBudgetSkip';
  }
}

/** Como `canSpend`, pero lanza `OddsBudgetSkip` en vez de devolver un booleano. */
/**
 * Quién pide el gasto. Tres clases, no dos (investigación del 6-dic):
 *
 *   false    el ciclo de FONDO: reserva + ritmo mensual. Nadie está mirando.
 *   'uso'    alguien ABRIÓ la app y sus cuotas eran viejas: se salta el ritmo mensual (si no, la
 *            app abierta seguía enseñando cuotas de ayer, que es el fallo), pero NO la reserva, y
 *            tiene un tope diario de créditos (`topeUsoDia`). Lo dispara solo la presencia (cargar
 *            la página o volver a ella), nunca un sondeo: una pestaña abierta no es «uso».
 *   true     ↻ o `npm run odds`: lo pidió una persona a propósito. Puede entrar en la reserva.
 */
export type ModoGasto = boolean | 'uso';

export function assertCanSpend(credits: number, manual: ModoGasto = false): void {
  const allowed = canSpend(credits, manual);
  if (!allowed.ok) throw new OddsBudgetSkip(allowed.reason, allowed.freno);
}

// ---------------------------------------------------------------------------
// El tope diario de «uso»
// ---------------------------------------------------------------------------
const KEY_USO_DIA = 'odds:usoDia';
/** Sin plan conocido (aún no hubo respuesta): unos tres ciclos de diciembre. */
const TOPE_USO_SIN_PLAN = 100;
const TOPE_USO_MINIMO = 30;
const TOPE_USO_CUOTA_PLAN = 0.01;

/** El día local (el servidor y quien lo usa están en la misma máquina; ver freshness.ts). */
function diaLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Créditos al día que puede gastar «abrir la app». `CUOTAS_AL_USAR_TOPE_DIA` manda si está; si
 * no, el 1 % del plan (200 en uno de 20.000: unas 6.000 al mes como mucho), y 30 como mínimo para
 * que el plan gratuito pueda al menos un ciclo.
 */
export function topeUsoDia(): number {
  if (env.cuotasAlUsarTopeDia != null) return env.cuotasAlUsarTopeDia;
  const plan = planTotal();
  if (plan == null) return TOPE_USO_SIN_PLAN;
  return Math.max(TOPE_USO_MINIMO, Math.round(plan * TOPE_USO_CUOTA_PLAN));
}

/** Créditos que «uso» lleva autorizados hoy (se apuntan al autorizar: el coste de la petición). */
export function gastoUsoHoy(now = new Date()): number {
  try {
    const v = JSON.parse(getMeta(KEY_USO_DIA) ?? 'null') as { dia?: string; creditos?: number } | null;
    return v && v.dia === diaLocal(now) && Number.isFinite(v.creditos) ? Number(v.creditos) : 0;
  } catch {
    return 0;
  }
}

const KEY_USO_MES = 'odds:usoMes';
const mesUtc = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** Créditos que «uso» lleva este mes (UTC, como la renovación supuesta del plan). */
export function gastoUsoMes(now = new Date()): number {
  try {
    const v = JSON.parse(getMeta(KEY_USO_MES) ?? 'null') as { mes?: string; creditos?: number } | null;
    return v && v.mes === mesUtc(now) && Number.isFinite(v.creditos) ? Number(v.creditos) : 0;
  } catch {
    return 0;
  }
}

/**
 * Techo de «uso» al mes: lo que no es del fondo (60 %) ni de la reserva (2 %). En el plan de 500,
 * 190; en el de 20.000, 7.600 (no llega a tocarse con el tope diario de 200). Sin él, el mínimo de
 * 30 al día se comía el plan pequeño hasta la reserva a mitad de mes (quant-reviewer, 6-dic).
 */
export function topeUsoMes(): number | null {
  const plan = planTotal();
  // La reserva de verdad, con su mínimo de 25: con el 2 % a secas el plan de 500 aún se quedaba sin
  // nada los últimos días (quant-reviewer, 6-dic).
  return plan == null ? null : Math.max(0, Math.floor(plan * (1 - AUTO_BUDGET_SHARE)) - quotaReserve());
}

function apuntarUso(credits: number, now: Date): void {
  setMeta(KEY_USO_DIA, JSON.stringify({ dia: diaLocal(now), creditos: Math.max(0, gastoUsoHoy(now) + credits) }));
  setMeta(KEY_USO_MES, JSON.stringify({ mes: mesUtc(now), creditos: Math.max(0, gastoUsoMes(now) + credits) }));
}

/**
 * Una petición «uso» que no llegó a contestar (sin red, o no 2xx) devuelve lo que se apuntó al
 * autorizarla: si no, cinco reintentos fallidos se comían el tope del día (quant-reviewer, 6-dic).
 * Si el proveedor cobrara también las fallidas, el fondo lo nota en `used`: se equivoca hacia gastar menos.
 */
export function devolverUso(credits: number, now = new Date()): void {
  apuntarUso(-credits, now);
}

export function canSpend(credits: number, manual: ModoGasto = false, now = new Date()): { ok: true } | { ok: false; reason: string; freno: Freno } {
  // Los topes de «uso» van primero: se cumplen aunque aún no se sepa nada del cupo.
  if (manual === 'uso') {
    const tope = topeUsoDia();
    const hoy = gastoUsoHoy(now);
    if (hoy + credits > tope) {
      return {
        ok: false,
        freno: 'tope_uso',
        reason:
          `tope diario de actualizaciones al abrir la app: llevas ${hoy} de ${tope} créditos hoy. ` +
          'Se reanuda mañana; el ciclo de fondo y ↻ siguen disponibles.',
      };
    }
    const techo = topeUsoMes();
    const mes = gastoUsoMes(now);
    if (techo != null && mes + credits > techo) {
      return {
        ok: false,
        freno: 'tope_uso',
        reason: `tope de actualizaciones al abrir la app del mes: llevas ${mes} de ${techo} créditos. El ciclo de fondo y ↻ siguen disponibles.`,
      };
    }
  }
  const { remaining, checkedAt } = getQuota();
  // Una lectura de otro mes tampoco vale para la reserva: el plan ya se renovó (quant-reviewer, 6-dic).
  if (remaining != null && lecturaDeEsteMes(checkedAt, now)) {
    const reserve = quotaReserve();
    const floor = manual === true ? 0 : reserve;
    if (remaining - credits < floor) {
      return {
        ok: false,
        freno: 'reserva',
        reason:
          `quedan ${remaining} peticiones del plan de The Odds API y esta operación cuesta ${credits}` +
          (manual === true ? '' : ` (se reservan ${reserve} para las actualizaciones manuales)`),
      };
    }
    // The reserve protects the END of the plan; the pace guard protects the middle
    // of the month, which is where a plan forty times bigger actually gets lost —
    // not by running to zero but by spending three weeks' worth in three days.
    if (manual === false) {
      const pace = withinMonthlyPace(credits, now);
      if (!pace.ok) return { ...pace, freno: 'ritmo' };
    }
  }
  if (manual === 'uso') apuntarUso(credits, now);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The free /sports listing, fetched once
// ---------------------------------------------------------------------------
export interface SportListing {
  key: string;
  active: boolean;
  has_outrights: boolean;
  title?: string;
  description?: string;
}

let cache: { at: number; sports: SportListing[] } | null = null;
/** Long enough that one refresh cycle makes one call; short enough to notice a
 *  tournament starting. The listing is free either way. */
const CACHE_MS = 10 * 60_000;

/**
 * Which sports are in season right now.
 *
 * FREE — it does not touch the quota, which is exactly why it is worth calling:
 * skipping a request for a league that is not playing costs nothing and saves
 * however many credits that request would have cost. Thirteen football leagues
 * are configured and maybe five are in season in any given week.
 */
export async function listSports(): Promise<SportListing[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.sports;
  // Cada fallo queda en la ejecución en curso, como los de las cuotas (auditoría del 22 de octubre,
  // hallazgo 3): el tenis lo captura y cae a la demostración, y sin anotarlo la ejecución decía
  // «ninguna petición a la API».
  let res: Response;
  try {
    res = await fetch(`${ODDS_API_BASE}/sports/?apiKey=${encodeURIComponent(env.oddsApiKey)}`, { signal: senalDeTiempo() });
  } catch (e) {
    anotarCuotas({ fallidas: 1, ultimoFallo: '/sports: sin_red' });
    throw new OddsApiError('sin_red', `Sin conexión con The Odds API: ${(e as Error).message}`);
  }
  recordQuota(res);
  if (!res.ok) {
    // La misma clasificación que las cuotas (oddsApi.ts). La versión anterior llamaba
    // «cupo agotado» al 429, que es «demasiadas peticiones seguidas»; el cupo agotado
    // llega como 401 OUT_OF_USAGE_CREDITS.
    const body = await res.text().catch(() => '');
    const f = classifyFailure(res.status, body);
    anotarCuotas({ fallidas: 1, ultimoFallo: `/sports: ${f.kind}` });
    if (f.kind === 'clave_invalida' || f.kind === 'sin_creditos') setOddsError(f.message);
    throw new OddsApiError(f.kind, `/sports: ${f.message}`, res.status, sinClave(body.slice(0, 500)));
  }
  let sports: SportListing[];
  try {
    sports = (await res.json()) as SportListing[];
  } catch (e) {
    anotarCuotas({ fallidas: 1, ultimoFallo: '/sports: respuesta_invalida (no es JSON)' });
    throw new OddsApiError('respuesta_invalida', `/sports: la respuesta no es JSON (${(e as Error).message})`, res.status);
  }
  // JSON que no es una lista (la página de un proxy, un error con 200): un fallo, como en las
  // cuotas (oddsApi.ts), y nunca a la caché (revisión data-guardian del 27 de octubre).
  if (!Array.isArray(sports)) {
    anotarCuotas({ fallidas: 1, ultimoFallo: '/sports: respuesta_invalida' });
    throw new OddsApiError('respuesta_invalida', '/sports: se esperaba una lista de competiciones', res.status);
  }
  setOddsError(null);
  cache = { at: Date.now(), sports };
  return sports;
}

/** Para los tests: olvidar la lista de competiciones guardada. */
export function olvidarListaDeportes(): void {
  cache = null;
}

/** The subset of `wanted` that is actually in season. */
export async function activeKeys(wanted: Iterable<string>): Promise<Set<string>> {
  const want = new Set(wanted);
  const active = new Set<string>();
  for (const s of await listSports()) {
    if (s.active && !s.has_outrights && want.has(s.key)) active.add(s.key);
  }
  return active;
}
