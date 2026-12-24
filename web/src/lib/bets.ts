// Types and client for the bet log.
//
// Money is left unlabelled on purpose — no €, no $. The same numbers work whether
// you stake euros, pesos or units, and inventing a currency the user never chose
// would be wrong on most installs.

import type { Clave, Traducir } from '../i18n';
import { num, pct } from './formato';

export type BetStatus = 'pending' | 'won' | 'lost' | 'void' | 'push' | 'half_won' | 'half_lost' | 'cashout';

/** Monedas con soporte (las mismas que el servidor, BET_CURRENCIES). */
export const MONEDAS = ['EUR', 'USD', 'GBP'] as const;

export interface Bet {
  /** E5: la instantánea enlazada (null = sin enlazar; falta en respuestas de antes). */
  snapshotId?: number | null;
  estimacion?: EstimacionEnlazada | null;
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
  /** La moneda de la apuesta; null en las antiguas (sin indicar). */
  currency: string | null;
  settled_at: string | null;
  notes: string | null;
  model_prob: number | null;
  market_prob: number | null;
  match_key: string | null;
  /** Etiquetas libres (Fase 5.16). */
  tags: string[];
  /** Pago bruto, con la apuesta; null mientras está pendiente. */
  payoutGross: number | null;
  /** null while pending — never 0, which would claim a settled break-even. */
  profit: number | null;
  risked: number;
  withModel: boolean | null;
  /** El inicio del partido (UTC), si se apuntó; ausente en servidores de antes. */
  commence_time?: string | null;
}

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
  /** La moneda de todos los importes del resumen (null = sin indicar). Nunca se mezclan. */
  moneda: string | null;
  monedas: { moneda: string | null; apuestas: number }[];
  totals: BetGroupSummary;
  pending: { bets: number; staked: number };
  bySport: BetGroupSummary[];
  byMarket: BetGroupSummary[];
  daily: { day: string; profit: number; bets: number; settled: number; staked: number }[];
  cumulative: { day: string; profit: number }[];
  modelAgreement: { with: BetGroupSummary; against: BetGroupSummary } | null;
  best: Bet | null;
  worst: Bet | null;
  longestWinStreak: number;
  longestLoseStreak: number;
}

export interface BetCandidateSide {
  label: string;
  modelProb: number | null;
  marketProb: number | null;
  odds: number | null;
}

export interface BetCandidate {
  sport: string;
  league: string | null;
  event: string;
  commenceTime: string;
  matchKey: string;
  sides: BetCandidateSide[];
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
  /** E5: la instantánea con la que se hace; null = sin enlazar. */
  snapshot_id?: number | null;
  /** El inicio del partido (UTC), si se sabe (propuesta 7 del 30-nov). */
  commence_time?: string | null;
}

/** Lo que decía la estimación enlazada a una apuesta (E5), tal como se guardó. */
export interface EstimacionEnlazada {
  captured_at: string;
  outcomes: string[];
  probs: number[];
  model_version: string | null;
}

export interface FieldError {
  field: string;
  message: string;
  /** Código estable del servidor (G2): se traduce con `apiError.<code>`; sin él, el texto tal cual. */
  code?: string;
  params?: Record<string, string | number>;
}

const BASE = '/api/bets';

/**
 * A failed write carries the server's per-field messages.
 *
 * Thrown rather than returned so a caller cannot forget to check, and typed so the
 * form can put each message under the field it belongs to instead of showing one
 * generic "something went wrong".
 */
export class BetRequestError extends Error {
  constructor(public errors: FieldError[]) {
    super(errors.map((e) => e.message).join(' '));
    this.name = 'BetRequestError';
  }
}

async function send<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (body && Array.isArray((body as { errors?: FieldError[] }).errors)) {
      throw new BetRequestError((body as { errors: FieldError[] }).errors);
    }
    // El motivo del servidor si lo dio (24-dic): antes se tiraba y solo quedaba el código.
    const error = (body as { error?: unknown } | null)?.error;
    throw new Error(typeof error === 'string' && error ? error : `HTTP ${res.status}`);
  }
  return body as T;
}

export const fetchBets = (q: Record<string, string> = {}) =>
  send<{ bets: Bet[] }>(`${BASE}?${new URLSearchParams(q)}`).then((r) => r.bets);

export const fetchBetSummary = (q: Record<string, string> = {}) =>
  send<BetSummary>(`${BASE}/summary?${new URLSearchParams(q)}`);

export const fetchBetCandidates = () =>
  send<{ candidates: BetCandidate[] }>(`${BASE}/candidates`).then((r) => r.candidates);

export const createBet = (input: BetInput) =>
  send<Bet>(BASE, { method: 'POST', body: JSON.stringify(input) });

export const patchBet = (id: number, patch: Partial<BetInput>) =>
  send<Bet>(`${BASE}/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });

export const deleteBet = (id: number) => send<void>(`${BASE}/${id}`, { method: 'DELETE' });

// ---------------------------------------------------------------------------
// Labels and formatting
// ---------------------------------------------------------------------------
export const STATUS_LABEL: Record<BetStatus, string> = {
  pending: 'Pendiente',
  won: 'Ganada',
  lost: 'Perdida',
  void: 'Anulada',
  push: 'Push (devuelta)',
  half_won: 'Media ganada',
  half_lost: 'Media perdida',
  cashout: 'Cashout',
};

export const MARKET_LABEL: Record<string, string> = {
  moneyline: 'Ganador',
  spread: 'Hándicap',
  total: 'Total',
  btts: 'Ambos marcan',
  score: 'Marcador',
  other: 'Otro',
};

export const SPORT_LABEL: Record<string, string> = {
  football: 'Fútbol',
  basketball: 'Baloncesto',
  baseball: 'Béisbol',
  nfl: 'NFL',
  nhl: 'NHL',
  ufc: 'UFC',
  tennis: 'Tenis',
  other: 'Otro',
};

/** Las mismas etiquetas, del catálogo (i18n): las tablas de arriba quedan como español de referencia. */
export const estadoDe = (t: Traducir, s: string) => (s in STATUS_LABEL ? t(`estadoApuesta.${s}` as Clave) : s);
export const mercadoDe = (t: Traducir, k: string) => (k in MARKET_LABEL ? t(`mercadoApuesta.${k}` as Clave) : k);
export const deporteDe = (t: Traducir, k: string) => (k in SPORT_LABEL ? t(`deporte.${k}` as Clave) : k);

/** A signed amount, always with its sign — so colour is never the only cue. */
export function signed(n: number, digits = 2): string {
  const s = sinCeros(num(n, digits));
  return n > 0 ? `+${s}` : s;
}

export function money(n: number, digits = 2): string {
  return sinCeros(num(n, digits));
}

export function pctSigned(n: number): string {
  const s = pct(n, 1);
  return n > 0 ? `+${s}` : s;
}

/** «12,00» → «12»: un importe redondo se lee mejor sin decimales (en los dos idiomas). */
const sinCeros = (s: string) => s.replace(/[.,]00$/, '');
