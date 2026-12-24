// The bet log: what was actually staked, and what it returned.
//
// ===========================================================================
// WHY THIS IS SEPARATE FROM THE PREDICTION LOG
// ===========================================================================
// The five prediction logs record what the MODEL claimed. This records what the
// PERSON did. Keeping them apart matters: a model's accuracy must not depend on
// which games somebody felt like backing, and a bettor's profit must not be
// flattered by only counting the games the model happened to like.
//
// They meet in one place — `model_prob` and `market_prob`, captured at the moment
// a bet is logged. That is what lets this answer the question a bookmaker's own
// app never will: WHEN I AGREED WITH THE MODEL, DID I DO BETTER?
//
// ===========================================================================
// PROFIT IS DERIVED, NEVER STORED
// ===========================================================================
// Correcting a status ("actually that was void") is the most common edit here,
// and a stored profit column would go stale on every one of them. So profit is a
// pure function of (status, stake, odds, payout), computed on read. One source of
// truth, and no migration needed the day a new status appears.

import { apuestaCentimos, arriesgadoCentimos, deCentimos, pagoBrutoCentimos } from './dinero.ts';
import { getDb } from './db.ts';
import { local } from './informes/tiempo.ts';

export type BetStatus = 'pending' | 'won' | 'lost' | 'void' | 'push' | 'half_won' | 'half_lost' | 'cashout';

export const BET_STATUSES: BetStatus[] = [
  'pending',
  'won',
  'lost',
  'void',
  // Rediseño de noviembre: «push» (empate en la línea) devuelve la apuesta entera, como void,
  // pero es otro hecho y se guarda con su nombre.
  'push',
  'half_won',
  'half_lost',
  'cashout',
];

/**
 * Monedas con soporte (D8): todas con céntimos (2 decimales). Una apuesta guarda la suya; las
 * anteriores a la columna no la tienen (NULL = «sin indicar») y no se suman con ninguna. Sin tipos
 * de cambio fechados no se convierte nada: los totales van por moneda.
 */
export const BET_CURRENCIES = ['EUR', 'USD', 'GBP'] as const;
export type BetCurrency = (typeof BET_CURRENCIES)[number];

/** Markets a bet can be on. `other` exists so nothing is unloggable. */
export const BET_MARKETS = ['moneyline', 'spread', 'total', 'btts', 'score', 'other'] as const;
export const BET_SPORTS = ['football', 'basketball', 'baseball', 'nfl', 'nhl', 'ufc', 'tennis', 'other'] as const;

export interface BetRow {
  id: number;
  created_at: string;
  placed_on: string;
  sport: string;
  league: string | null;
  event: string;
  market: string;
  selection: string;
  odds: number;
  stake: number;
  status: BetStatus;
  payout: number | null;
  /** La moneda de la apuesta, o null en las anteriores a la columna (sin indicar). */
  currency: string | null;
  settled_at: string | null;
  notes: string | null;
  model_prob: number | null;
  market_prob: number | null;
  match_key: string | null;
  /** Etiquetas libres (Fase 5.16), guardadas como JSON. */
  tags: string[];
  /** La instantánea con la que se hizo (E5); null = sin enlazar (todas las de antes de v30). */
  snapshot_id: number | null;
  /** El inicio del partido (UTC), si se apuntó; null = desconocido. Propuesta 7 del 30-nov (v33). */
  commence_time: string | null;
}

export interface Bet extends BetRow {
  /** Pago bruto (con la apuesta), en céntimos exactos. null mientras está pendiente. */
  payoutGross: number | null;
  /** Net result. null while pending — 0 would claim a settled break-even. */
  profit: number | null;
  /** Stake at risk, i.e. 0 once a bet is void. Denominator for ROI. */
  risked: number;
  /** True when the bet backed the side the model preferred. */
  withModel: boolean | null;
  /** E5: la instantánea enlazada y lo que decía, tal como se guardó; null si no está enlazada. */
  snapshotId: number | null;
  estimacion: { captured_at: string; outcomes: string[]; probs: number[]; model_version: string | null } | null;
}


/**
 * Lo que volvió, CON la apuesta (pago bruto), redondeado a céntimos una sola vez:
 *
 *   won        s·d              lost       0
 *   void/push  s                half_won   s/2·d + s/2      half_lost  s/2
 *   cashout    lo que pagó la casa (no sale de la cuota)
 *
 * null mientras está pendiente: 0 diría que se perdió.
 */
export function payoutOf(b: Pick<BetRow, 'status' | 'stake' | 'odds' | 'payout'>): number | null {
  // Aritmética decimal exacta y un solo redondeo al céntimo, la mitad hacia arriba (dinero.ts, B2):
  // 1,02 a 1,25 ganada paga 1,28, no 1,27. La vista previa del formulario usa el mismo módulo.
  const c = pagoBrutoCentimos(b.stake, b.odds, b.status, b.payout);
  return c == null ? null : deCentimos(c);
}

/**
 * What a bet returned, net of the stake: pago bruto − apuesta, en céntimos.
 *
 * `null` for pending is deliberate and load-bearing: 0 would mean "settled at
 * break-even", and averaging a pile of not-yet-known results as zeroes is how a
 * tracker quietly reports a 0% ROI on an unfinished week. A void or push is
 * refunded: no profit, and — see `riskedOf` — no stake risked either.
 */
export function profitOf(b: Pick<BetRow, 'status' | 'stake' | 'odds' | 'payout'>): number | null {
  const pago = pagoBrutoCentimos(b.stake, b.odds, b.status, b.payout);
  const s = apuestaCentimos(b.stake);
  return pago == null || s == null ? null : deCentimos(pago - s);
}

/** Stake that was genuinely at risk. Void returns nothing, so it risks nothing. */
export function riskedOf(b: Pick<BetRow, 'status' | 'stake'>): number {
  return deCentimos(arriesgadoCentimos(b.stake, b.status) ?? 0);
}

/**
 * Did this bet back the side the model liked?
 *
 * Only answerable when both probabilities were captured AND they disagree enough
 * to mean anything. A bet on a side the model gave 50.2% is not "with the model",
 * it is a coin flip the model also called a coin flip, and counting it either way
 * would just add noise to the comparison.
 */
const AGREEMENT_THRESHOLD = 0.02;

function withModelOf(b: Pick<BetRow, 'model_prob' | 'market_prob'>): boolean | null {
  if (b.model_prob == null || b.market_prob == null) return null;
  const edge = b.model_prob - b.market_prob;
  if (Math.abs(edge) < AGREEMENT_THRESHOLD) return null;
  return edge > 0;
}

function decorate(r: BetRow): Bet {
  let tags: string[] = [];
  try {
    tags = Array.isArray(JSON.parse((r as unknown as { tags: string | null }).tags ?? '[]')) ? (JSON.parse((r as unknown as { tags: string | null }).tags ?? '[]') as string[]) : [];
  } catch {
    tags = [];
  }
  const snapshotId = r.snapshot_id == null ? null : Number(r.snapshot_id);
  return { ...r, tags, payoutGross: payoutOf(r), profit: profitOf(r), risked: riskedOf(r), withModel: withModelOf(r), snapshotId, estimacion: snapshotId == null ? null : estimacionDe(snapshotId) };
}

/** Lo que decía una instantánea, tal como se guardó (o null si ya no está). */
function estimacionDe(id: number): Bet['estimacion'] {
  try {
    const s = getDb().prepare('SELECT captured_at, outcomes, probs, model_version FROM prediction_snapshots WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!s) return null;
    return { captured_at: String(s.captured_at), outcomes: JSON.parse(String(s.outcomes)) as string[], probs: JSON.parse(String(s.probs)) as number[], model_version: (s.model_version as string | null) ?? null };
  } catch {
    return null;
  }
}

/**
 * ¿Se puede enlazar esta apuesta a esa instantánea? (E5) Tiene que existir y ser del mismo deporte y,
 * si la apuesta dice su partido, del mismo partido. null si vale; el motivo si no.
 */
export function problemaDeEnlace(snapshotId: number, sport: string | undefined, matchKey: string | null | undefined): ErrorDeEnlace | null {
  const s = getDb().prepare('SELECT sport, match_key FROM prediction_snapshots WHERE id = ?').get(snapshotId) as { sport: string; match_key: string } | undefined;
  if (!s) return new ErrorDeEnlace('apuesta.enlace-no-existe', 'Esa estimación no existe.');
  if (sport && s.sport !== sport) return new ErrorDeEnlace('apuesta.enlace-otro-deporte', 'La estimación es de otro deporte.');
  if (matchKey && s.match_key !== matchKey) return new ErrorDeEnlace('apuesta.enlace-otro-partido', 'La estimación es de otro partido.');
  return null;
}

const SELECT = `SELECT id, created_at, placed_on, sport, league, event, market, selection,
                       odds, stake, status, payout, currency, settled_at, notes,
                       model_prob, market_prob, match_key, tags, snapshot_id, commence_time
                  FROM bets`;

export interface BetFilter {
  from?: string;
  to?: string;
  sport?: string;
  status?: string;
  /** Una moneda, o 'none' para las que no la tienen. */
  currency?: string;
}

/** What node:sqlite accepts as a bound parameter. */
type SqlParam = string | number | null;

export function listBets(f: BetFilter = {}): Bet[] {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (f.from) {
    where.push('placed_on >= ?');
    params.push(f.from);
  }
  if (f.to) {
    where.push('placed_on <= ?');
    params.push(f.to);
  }
  if (f.sport) {
    where.push('sport = ?');
    params.push(f.sport);
  }
  if (f.status) {
    where.push('status = ?');
    params.push(f.status);
  }
  if (f.currency === 'none') where.push('currency IS NULL');
  else if (f.currency) {
    where.push('currency = ?');
    params.push(f.currency);
  }
  const sql = `${SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
               ORDER BY placed_on DESC, id DESC`;
  return (getDb().prepare(sql).all(...params) as unknown as BetRow[]).map(decorate);
}

export function getBet(id: number): Bet | null {
  const r = getDb().prepare(`${SELECT} WHERE id = ?`).get(id) as unknown as BetRow | undefined;
  return r ? decorate(r) : null;
}

export interface BetInput {
  placed_on?: string;
  sport: string;
  league?: string | null;
  event: string;
  market: string;
  selection: string;
  odds: number;
  stake: number;
  status?: BetStatus;
  payout?: number | null;
  notes?: string | null;
  model_prob?: number | null;
  market_prob?: number | null;
  match_key?: string | null;
  tags?: string[] | null;
  currency?: string | null;
  /** E5: la instantánea con la que se hizo; null o ausente = sin enlazar. */
  snapshot_id?: number | null;
  /** El inicio del partido (instante ISO en UTC), si se sabe; null = desconocido. */
  commence_time?: string | null;
  /**
   * Cuándo se liquidó, si se sabe de antes (la importación por CSV, ya validada: legible, no antes de
   * colocarse, no en el futuro). Sin él, una apuesta que entra ya liquidada toma «ahora». La API no lo
   * acepta en el cuerpo (bets/validar.ts no lo lee): solo lo pasa el importador.
   */
  settled_at?: string | null;
}

/** Today in the SERVER's local zone, which is where the user is. */
/**
 * Hoy, en la zona de la política (APP_TIMEZONE, o la del servidor): el día que se apunta como
 * colocación cuando no se dice otro. Es el mismo calendario que los límites de pérdida.
 */
function today(): string {
  const d = new Date();
  const z = process.env.APP_TIMEZONE?.trim();
  if (z) {
    try {
      // formatToParts y no el formato de un idioma: la fecha sale siempre como AAAA-MM-DD (data-guardian).
      return local(d, z).fecha;
    } catch {
      // Una APP_TIMEZONE mal escrita: la fecha del servidor, como antes (los límites lo dirán).
    }
  }
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Un enlace de apuesta a instantánea que no vale (E5): la ruta lo devuelve como 400. */
export class ErrorDeEnlace extends Error {
  constructor(public code: 'apuesta.enlace-no-existe' | 'apuesta.enlace-otro-deporte' | 'apuesta.enlace-otro-partido', mensaje: string) {
    super(mensaje);
  }
}

/**
 * Las etiquetas como se guardan: recortadas, sin vacías ni repetidas, de 30 caracteres y 12 como
 * mucho. La API y la importación por CSV usan esta misma regla (revisión data-guardian).
 */
export function normalizarEtiquetas(xs: readonly string[]): string[] {
  return [...new Set(xs.map((x) => x.trim().slice(0, 30)).filter(Boolean))].slice(0, 12);
}

export function createBet(input: BetInput): Bet {
  if (input.snapshot_id != null) {
    const p = problemaDeEnlace(input.snapshot_id, input.sport, input.match_key);
    if (p) throw p;
  }
  const status = input.status ?? 'pending';
  const now = new Date().toISOString();
  const info = getDb()
    .prepare(
      `INSERT INTO bets (created_at, placed_on, sport, league, event, market, selection,
                         odds, stake, status, payout, settled_at, notes,
                         model_prob, market_prob, match_key, tags, currency, snapshot_id, commence_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      now,
      input.placed_on || today(),
      input.sport,
      input.league ?? null,
      input.event,
      input.market,
      input.selection,
      input.odds,
      input.stake,
      status,
      input.payout ?? null,
      status === 'pending' ? null : (input.settled_at ?? now),
      input.notes ?? null,
      input.model_prob ?? null,
      input.market_prob ?? null,
      input.match_key ?? null,
      JSON.stringify(input.tags ?? []),
      input.currency ?? null,
      input.snapshot_id ?? null,
      input.commence_time ?? null,
    );
  return getBet(Number(info.lastInsertRowid)) as Bet;
}

/** Patch a bet. Only the fields present are touched. */
export function updateBet(id: number, patch: Partial<BetInput>): Bet | null {
  // La lectura, la comprobación del enlace y el UPDATE, juntos (revisión data-guardian de E5): un
  // cambio de deporte o de partido en una apuesta enlazada se vuelve a comprobar con los valores de
  // DESPUÉS del cambio, salvo que el mismo cambio quite el enlace.
  const db = getDb();
  db.exec('BEGIN');
  try {
    const r = actualizarApuesta(id, patch);
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function actualizarApuesta(id: number, patch: Partial<BetInput>): Bet | null {
  const existing = getBet(id);
  if (!existing) return null;
  const tocaEnlace = 'snapshot_id' in patch || 'sport' in patch || 'match_key' in patch;
  const enlace = 'snapshot_id' in patch ? (patch.snapshot_id ?? null) : existing.snapshot_id;
  if (tocaEnlace && enlace != null) {
    const p = problemaDeEnlace(enlace, patch.sport ?? existing.sport, 'match_key' in patch ? patch.match_key : existing.match_key);
    if (p) throw p;
  }

  const sets: string[] = [];
  const params: SqlParam[] = [];
  const put = (col: string, value: SqlParam) => {
    sets.push(`${col} = ?`);
    params.push(value);
  };

  for (const col of [
    'placed_on', 'sport', 'league', 'event', 'market', 'selection',
    'odds', 'stake', 'status', 'payout', 'notes', 'model_prob', 'market_prob', 'match_key', 'currency', 'snapshot_id', 'commence_time',
  ] as const) {
    if (col in patch) put(col, ((patch as Record<string, unknown>)[col] ?? null) as SqlParam);
  }
  // Settling stamps the time; un-settling clears it, so a status corrected back
  // to pending does not keep a settlement date it no longer has. Correcting the result of a bet that
  // is ALREADY settled (won → lost) keeps its settlement time: the money moved when it settled, not
  // when the typo was fixed (seguimiento del PR #18, R8: los límites de pérdida cuentan por este día).
  if (patch.status) {
    // Only pending → settled stamps «now». A settled row that has no settled_at (hand-edited) keeps
    // having none: stamping it would invent a settlement day (data-guardian).
    if (patch.status === 'pending') put('settled_at', null);
    else if (existing.status === 'pending') put('settled_at', new Date().toISOString());
  }
  if (sets.length === 0) return existing;

  params.push(id);
  getDb().prepare(`UPDATE bets SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getBet(id);
}

export function deleteBet(id: number): boolean {
  return getDb().prepare('DELETE FROM bets WHERE id = ?').run(id).changes > 0;
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
export interface BetGroupSummary {
  key: string;
  bets: number;
  settled: number;
  staked: number;
  risked: number;
  profit: number;
  roi: number | null;
  wins: number;
  losses: number;
  hitRate: number | null;
}

export interface BetSummary {
  /**
   * La moneda de TODOS los importes de este resumen (null = sin indicar). Nunca se suman monedas
   * distintas (T29): sin filtro y con varias, se resume la de más apuestas y `monedas` dice cuáles hay.
   */
  moneda: string | null;
  monedas: { moneda: string | null; apuestas: number }[];
  totals: BetGroupSummary;
  pending: { bets: number; staked: number };
  bySport: BetGroupSummary[];
  byMarket: BetGroupSummary[];
  /** Daily net profit, for the calendar. Only days with settled bets appear. */
  daily: { day: string; profit: number; bets: number; settled: number; staked: number }[];
  /** Running profit in chronological order, for the curve. */
  cumulative: { day: string; profit: number }[];
  /**
   * Did agreeing with the model help? Split only over bets where the question
   * is answerable — both probabilities captured and a real disagreement.
   */
  modelAgreement: { with: BetGroupSummary; against: BetGroupSummary } | null;
  /** Biggest single win and loss, because they explain a lot of any ROI. */
  best: Bet | null;
  worst: Bet | null;
  longestWinStreak: number;
  longestLoseStreak: number;
}

function emptyGroup(key: string): BetGroupSummary {
  return { key, bets: 0, settled: 0, staked: 0, risked: 0, profit: 0, roi: null, wins: 0, losses: 0, hitRate: null };
}

/** A cents integer: every amount here already has at most two decimals (dinero.ts). */
const cent = (x: number) => Math.round(x * 100);
/** The stake in cents, rounded once and exactly like payoutOf/profitOf (a legacy 1,005 is 1,01). */
const stakeCent = (x: number) => apuestaCentimos(x) ?? cent(x);

// Groups accumulate money in INTEGER CENTS and `finish` converts once: ten bets of 0,26 add up to
// 2,60, not 2,5999… (B2).
function accumulate(group: BetGroupSummary, b: Bet): void {
  group.bets++;
  group.staked += stakeCent(b.stake);
  if (b.profit == null) return; // pending contributes nothing but the count
  group.settled++;
  group.risked += cent(b.risked);
  group.profit += cent(b.profit);
  if (b.profit > 0) group.wins++;
  else if (b.profit < 0) group.losses++;
}

function finish(group: BetGroupSummary): BetGroupSummary {
  // ROI is profit over stake AT RISK, not over everything ever staked: a refunded
  // void neither won nor lost, and letting it inflate the denominator would make
  // a run of pushes look like a slow bleed.
  group.roi = group.risked > 0 ? group.profit / group.risked : null;
  const decided = group.wins + group.losses;
  group.hitRate = decided > 0 ? group.wins / decided : null;
  // From cents to units at the edge, once, so the UI never has to.
  group.staked = deCentimos(group.staked);
  group.risked = deCentimos(group.risked);
  group.profit = deCentimos(group.profit);
  return group;
}

export function summarizeBets(f: BetFilter = {}): BetSummary {
  const todas = listBets({ ...f, currency: undefined });
  const cuenta = new Map<string | null, number>();
  for (const b of todas) cuenta.set(b.currency, (cuenta.get(b.currency) ?? 0) + 1);
  // Por defecto, la de más apuestas; en un empate, una moneda indicada antes que «sin indicar».
  const monedas = [...cuenta].map(([moneda, apuestas]) => ({ moneda, apuestas })).sort((a, b) => b.apuestas - a.apuestas || Number(a.moneda == null) - Number(b.moneda == null) || String(a.moneda).localeCompare(String(b.moneda)));
  const moneda: string | null = f.currency === 'none' ? null : f.currency ? f.currency : (monedas[0]?.moneda ?? null);
  const bets = todas.filter((b) => b.currency === moneda);

  const totals = emptyGroup('total');
  const pending = { bets: 0, staked: 0 };
  const bySport = new Map<string, BetGroupSummary>();
  const byMarket = new Map<string, BetGroupSummary>();
  const days = new Map<string, { profit: number; bets: number; settled: number; staked: number }>();
  const withModel = emptyGroup('with');
  const againstModel = emptyGroup('against');
  let answerable = 0;

  for (const b of bets) {
    accumulate(totals, b);
    if (b.profit == null) {
      pending.bets++;
      pending.staked += stakeCent(b.stake);
    }

    const sport = bySport.get(b.sport) ?? emptyGroup(b.sport);
    accumulate(sport, b);
    bySport.set(b.sport, sport);

    const market = byMarket.get(b.market) ?? emptyGroup(b.market);
    accumulate(market, b);
    byMarket.set(b.market, market);

    const day = days.get(b.placed_on) ?? { profit: 0, bets: 0, settled: 0, staked: 0 };
    day.bets++;
    day.staked += stakeCent(b.stake);
    if (b.profit != null) {
      day.profit += cent(b.profit);
      day.settled++;
    }
    days.set(b.placed_on, day);

    if (b.withModel != null) {
      answerable++;
      accumulate(b.withModel ? withModel : againstModel, b);
    }
  }

  const daily = [...days.entries()]
    .map(([day, d]) => ({ day, profit: deCentimos(d.profit), bets: d.bets, settled: d.settled, staked: deCentimos(d.staked) }))
    .sort((a, b) => a.day.localeCompare(b.day));

  let running = 0;
  const cumulative = daily.map((d) => {
    running += cent(d.profit);
    return { day: d.day, profit: deCentimos(running) };
  });

  // Streaks over settled bets in chronological order. Void breaks nothing — it
  // is not a result — so it is skipped rather than counted as a loss.
  const chrono = bets
    .filter((b) => b.profit != null && b.status !== 'void' && b.status !== 'push')
    .sort((a, b) => a.placed_on.localeCompare(b.placed_on) || a.id - b.id);
  let win = 0;
  let lose = 0;
  let bestWin = 0;
  let worstLose = 0;
  for (const b of chrono) {
    if ((b.profit as number) > 0) {
      win++;
      lose = 0;
    } else if ((b.profit as number) < 0) {
      lose++;
      win = 0;
    }
    bestWin = Math.max(bestWin, win);
    worstLose = Math.max(worstLose, lose);
  }

  const settled = bets.filter((b) => b.profit != null);
  const best = settled.reduce<Bet | null>((m, b) => (!m || (b.profit as number) > (m.profit as number) ? b : m), null);
  const worst = settled.reduce<Bet | null>((m, b) => (!m || (b.profit as number) < (m.profit as number) ? b : m), null);

  return {
    moneda,
    monedas,
    totals: finish(totals),
    pending: { bets: pending.bets, staked: deCentimos(pending.staked) },
    bySport: [...bySport.values()].map(finish).sort((a, b) => b.bets - a.bets),
    byMarket: [...byMarket.values()].map(finish).sort((a, b) => b.bets - a.bets),
    daily,
    cumulative,
    // Below a handful of answerable bets the split is noise dressed as a finding,
    // so it is withheld rather than shown with a caveat nobody reads.
    modelAgreement:
      answerable >= 10 ? { with: finish(withModel), against: finish(againstModel) } : null,
    best,
    worst,
    longestWinStreak: bestWin,
    longestLoseStreak: worstLose,
  };
}
