// Qué tabla vive en qué fichero. UNA lista, y de aquí beben la migración, la publicación
// nocturna, `verify:data` y el doctor.
//
// `history.db`: lo que se puede volver a bajar (resultados, equipos, ratings, próximos,
// medidas derivadas). Se reconstruye cada noche y se publica.
// `ledger.db`: lo que no se puede volver a conseguir: lo que el modelo dijo antes de cada
// partido, las apuestas (de papel y tuyas), cada precio observado, las evaluaciones de
// confianza, las sesiones. Publicarlo sería publicar a una persona; perderlo, perder meses.

export const TABLAS_LEDGER: readonly string[] = [
  // Lo que el modelo dijo antes del partido, por deporte.
  'prediction_log',
  'fb_prediction_log',
  'bb_prediction_log',
  'bsb_prediction_log',
  'naf_prediction_log',
  'nhl_prediction_log',
  'ufc_prediction_log',
  // Dinero: el banco de papel, las señales y tus apuestas.
  'paper_bets',
  'edge_signals',
  'bets',
  // Cada precio que se vio, y el último estado de cada cuota (apunta a odds_snapshots; lote B, B2).
  'odds_snapshots',
  'odds_event_observations',
  'odds_quote_state',
  // Capa de confianza y pre-partido.
  'prediction_snapshots',
  'prematch_final',
  'prediction_assessments',
  'shadow_predictions',
  'alerts',
  // Seguimiento de la persona (Fase 5) y estimaciones guardadas (rediseño de noviembre).
  'watchlist',
  'saved_predictions',
  // Laboratorio de estrategias (Fase 6).
  'strategies',
  'strategy_bets',
  // Bandeja e informes archivados (Fase 6).
  'inbox',
  'reports',
  // Operación.
  'sessions',
  'error_log',
  'ingestion_runs',
  'settings',
  // Reservadas: las crean fases posteriores (2C y 3). Están aquí para que, cuando nazcan,
  // nazcan en el fichero correcto sin tocar esta lista otra vez.
  'weather_observations',
  'policy_versions',
  // Fase 3: operación.
  'scheduler_jobs',
  'notification_log',
  'notification_pending',
  'push_subscriptions',
];

/** Las que todavía no crea ninguna migración; `verify:data` no exige que existan. */
export const TABLAS_LEDGER_RESERVADAS: readonly string[] = [];

const LEDGER = new Set(TABLAS_LEDGER);

export function esLedger(tabla: string): boolean {
  return LEDGER.has(tabla);
}

/**
 * Claves de `meta` que son ESTADO del libro mayor, no procedencia de datos. Van a
 * `ledger.settings` para que sobrevivan a una base de historia nueva (`fetch-data`) y no
 * viajen a la base publicada.
 */
export const CLAVES_LEDGER: readonly string[] = [
  'paper:startedAt',
  'paper:lastRun',
  'prematch_cycle_at',
  // Los interruptores apagados desde Ajustes y los ajustes del usuario (revisión data-guardian del 29
  // de octubre): en la historia, una nueva (fetch-data --force) los borraba sin decirlo.
  'features.anulaciones',
  'ajustes.usuario',
  // Lo gastado «al usar la app» (6-dic): la cuenta del tope no puede volver a cero con una historia nueva.
  'odds:usoDia',
  'odds:usoMes',
];
/**
 * `programador-cuotas:` (6-dic): el estado del programador de cuotas lleva las horas a las que se usó la app; no
 * viaja con una copia de la historia, y una historia nueva no provoca un ciclo de más (data-guardian).
 */
// `emparejar:` (24-dic): qué registros ya se repasaron. Publicada con la historia, haría saltarse el repaso a otros.
export const PREFIJOS_LEDGER: readonly string[] = ['emparejar:', 'backup:', 'retention:', 'policy:', 'scheduler:', 'telegram:', 'programador-cuotas:'];

/**
 * Las claves del dueño que la migración 27 recoge de `main.meta` (y que su copia en la historia
 * recupera si se restaura un libro mayor de antes). `fetch-data` conserva solo estas de la historia
 * local: el resto del estado del libro mayor no tiene quién lo lea en la historia. La migración lleva
 * su propia lista fija; añadir una clave aquí no la importa en los libros mayores que ya pasaron la 27:
 * hace falta una migración nueva.
 */
export const CLAVES_RECUPERABLES: readonly string[] = ['features.anulaciones', 'ajustes.usuario'];

export function claveEsLedger(clave: string): boolean {
  return CLAVES_LEDGER.includes(clave) || PREFIJOS_LEDGER.some((p) => clave.startsWith(p));
}
