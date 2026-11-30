// SQLite storage layer built on Node's built-in `node:sqlite` (no native build
// step required). Data is cached locally in data/tennis.db so we never depend on
// repeated network calls once ingested.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config.ts';
import { lectorPorDefecto } from './features.ts';
import { ODDS_SNAPSHOT_SCHEMA } from './odds/schema.ts';
import { PREMATCH_SCHEMA } from './prematch/schema.ts';
import { ASSESSMENT_SCHEMA } from './trust/schema.ts';
import { SHADOW_SCHEMA } from './shadow/schema.ts';
import { ALERTS_SCHEMA } from './alerts/schema.ts';
import { EDGE_SIGNALS_SCHEMA, NHL_LOG_TRIGGERS, PAPER_BET_COLUMNS, PAPER_TRIGGERS, PREDICTION_LOG_TRIGGERS, UFC_LOG_TRIGGERS } from './paper/schema.ts';
import { SESSIONS_SCHEMA } from './auth/sessions.ts';
import { EXTERNAL_ELO_SCHEMA } from './football/ingest/clubelo.ts';
import { BULLPEN_SCHEMA } from './baseball/ingest/bullpen.ts';
import { WEATHER_SCHEMA } from './weather/schema.ts';
import { SCHEDULER_SCHEMA } from './scheduler/schema.ts';
import { POLICY_SCHEMA } from './staking/policySchema.ts';
import { NOTIFICATIONS_SCHEMA } from './notifications/schema.ts';
import { MONITORING_SCHEMA } from './monitoring/schema.ts';
import { SIMULATION_SCHEMA } from './simulation/schema.ts';
import { WATCHLIST_SCHEMA } from './watchlist/schema.ts';
import { STRATEGIES_SCHEMA } from './estrategias/schema.ts';
import { INBOX_SCHEMA } from './bandeja/schema.ts';
import { REPORTS_SCHEMA } from './informes/schema.ts';
import { NHL_PUBLICADA_SCHEMA, NHL_REGISTRO_SCHEMA, NHL_SCHEMA } from './nhl/schema.ts';
import { UFC_PUBLICADA_SCHEMA, UFC_REGISTRO_SCHEMA, UFC_SCHEMA } from './ufc/schema.ts';
import { ERROR_LOG_SCHEMA } from './security/errors.ts';
import { HISTORY_DB_PATH, LAYOUT, LEDGER_DB_PATH, LEDGER_SCHEMA, LEGACY_DB_PATH, rutaPrincipal, LEDGER_MARCA_PATH, directorioCopias, PATRON_COPIA, apartarLateralesHuerfanos } from './db/layout.ts';
import { ledgerize, masterDe } from './db/ledgerize.ts';
import { migrar, type Migracion } from './db/migrations.ts';
import { hayQuePartir, partirBase } from './db/split.ts';
import { QUOTE_STATE_SCHEMA } from './odds/schema.ts';
import { claveEsLedger } from './db/tables.ts';
import { TRIGGERS_PREPARTIDO } from './prematch/tiempo.ts';

let db: DatabaseSync | null = null;

// ===========================================================================
// DOS FICHEROS (Fase 2)
// ===========================================================================
// `history.db` es la conexión principal y `ledger.db` va adjunta como `ledger` (ver
// db/layout.ts). Las consultas de toda la app siguen sin prefijo: SQLite resuelve un nombre
// primero en la principal y después en la adjunta. Lo único que cambia es la CREACIÓN: las
// tablas del libro mayor (db/tables.ts) se crean con prefijo, y eso lo hace `ledgerize` sobre
// el texto de los esquemas, no cada esquema a mano.
//
// PRAGMAs: WAL en los dos ficheros. El comentario que había aquí decía que WAL dejaba a un
// lector de otro proceso con una vista vieja; no es así: cada transacción nueva ve el último
// COMMIT. Lo que WAL sí exige es un checkpoint antes de empaquetar el fichero (lo hace
// `npm run db:export-history`), y `synchronous=NORMAL` es seguro con WAL.

/** Todo el esquema (tablas, índices y triggers de los ocho módulos), ya con los prefijos. */
export function esquemaCompleto(schema: string = LEDGER_SCHEMA): string {
  return [ESQUEMA_BASE, ODDS_SNAPSHOT_SCHEMA, EDGE_SIGNALS_SCHEMA, PREMATCH_SCHEMA, ASSESSMENT_SCHEMA, SHADOW_SCHEMA, ALERTS_SCHEMA, SESSIONS_SCHEMA, ERROR_LOG_SCHEMA, SETTINGS_SCHEMA, INGESTION_RUNS_SCHEMA, EXTERNAL_ELO_SCHEMA, BULLPEN_SCHEMA, WEATHER_SCHEMA, SCHEDULER_SCHEMA, POLICY_SCHEMA, NOTIFICATIONS_SCHEMA, MONITORING_SCHEMA, SIMULATION_SCHEMA, WATCHLIST_SCHEMA]
    .map((sql) => ledgerize(sql, schema))
    .join('\n');
}

export const SETTINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
`;

export const INGESTION_RUNS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ingestion_runs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    source        TEXT NOT NULL,
    started_at    TEXT NOT NULL,
    finished_at   TEXT,
    status        TEXT NOT NULL CHECK (status IN ('running', 'ok', 'error')),
    rows_added    INTEGER,
    rows_updated  INTEGER,
    error         TEXT,
    detail        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ingestion_runs_source ON ingestion_runs (source, started_at);
`;

/** Anomalías de ingesta (migración 24): una fila por cosa rara de un fichero de una fuente. */
export const INGEST_ANOMALIAS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ingest_anomalias (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    fuente       TEXT NOT NULL,
    fichero      TEXT NOT NULL,
    linea        INTEGER NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('campos_de_menos', 'campos_de_mas', 'faltan_datos', 'duplicado_exacto', 'duplicado_con_otros_datos', 'clave_repetida')),
    accion       TEXT NOT NULL CHECK (accion IN ('recuperada', 'descartada', 'conservada')),
    id_fuente    TEXT,
    detalle      TEXT NOT NULL,
    detectada_en TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ingest_anomalias ON ingest_anomalias (fuente, fichero);
`;

/**
 * Cómo escribe una fuente a un club que ya está en fb_teams («Napoli» → ssc-napoli). Lo aprende la
 * ingesta de football-data por los partidos en común con openfootball (footballData.ts,
 * emparejarNombres), y buildTeamIndex lo usa, sin tapar nunca un nombre que ya resolvía: así las casas
 * (odds.ts) y ClubElo, que escriben parecido, siguen encontrando al club (revisión data-guardian del 14
 * de noviembre, F1). En la historia: se reconstruye desde las fuentes.
 */
export const FB_TEAM_ALIASES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS fb_team_aliases (
    league     TEXT NOT NULL,
    alias      TEXT NOT NULL,     -- la grafía de la fuente, tal cual
    team_id    TEXT NOT NULL,
    fuente     TEXT NOT NULL,
    season     INTEGER,           -- la temporada más reciente de la que sale
    updated_at TEXT NOT NULL,
    PRIMARY KEY (league, alias)
  );
`;

/** Los índices de la Fase 2 (migración 2). Los nombres van sin prefijo: ledgerize lo pone. */
export const INDICES_FASE_2 = `
  CREATE INDEX IF NOT EXISTS idx_snap_sport_book ON odds_snapshots (sport, event_id, bookmaker, observed_at);
  CREATE INDEX IF NOT EXISTS idx_predlog_upcoming ON prediction_log (upcoming_id);
  CREATE INDEX IF NOT EXISTS idx_fb_predlog_upcoming ON fb_prediction_log (upcoming_id);
  CREATE INDEX IF NOT EXISTS idx_bb_predlog_upcoming ON bb_prediction_log (upcoming_id);
  CREATE INDEX IF NOT EXISTS idx_bsb_predlog_upcoming ON bsb_prediction_log (upcoming_id);
  CREATE INDEX IF NOT EXISTS idx_naf_predlog_upcoming ON naf_prediction_log (upcoming_id);
  CREATE INDEX IF NOT EXISTS idx_predlog_commence ON prediction_log (tour, commence_time);
  CREATE INDEX IF NOT EXISTS idx_fb_predlog_commence ON fb_prediction_log (league, commence_time);
  CREATE INDEX IF NOT EXISTS idx_bb_predlog_commence ON bb_prediction_log (league, commence_time);
  CREATE INDEX IF NOT EXISTS idx_bsb_predlog_commence ON bsb_prediction_log (league, commence_time);
  CREATE INDEX IF NOT EXISTS idx_naf_predlog_commence ON naf_prediction_log (league, commence_time);
  CREATE INDEX IF NOT EXISTS idx_predlog_pendientes ON prediction_log (commence_time) WHERE resolved_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_fb_predlog_pendientes ON fb_prediction_log (commence_time) WHERE resolved_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_bb_predlog_pendientes ON bb_prediction_log (commence_time) WHERE resolved_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_bsb_predlog_pendientes ON bsb_prediction_log (commence_time) WHERE resolved_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_naf_predlog_pendientes ON naf_prediction_log (commence_time) WHERE resolved_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_signals_sport_event ON edge_signals (sport, event_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_assess_partido ON prediction_assessments (sport, match_key, id);
  CREATE INDEX IF NOT EXISTS idx_upcoming_commence ON upcoming_matches (commence_time);
  CREATE INDEX IF NOT EXISTS idx_fb_upcoming_commence ON fb_upcoming (commence_time);
  CREATE INDEX IF NOT EXISTS idx_bb_upcoming_commence ON bb_upcoming (commence_time);
  CREATE INDEX IF NOT EXISTS idx_bsb_upcoming_commence ON bsb_upcoming (commence_time);
  CREATE INDEX IF NOT EXISTS idx_naf_upcoming_commence ON naf_upcoming (commence_time);
`;

/**
 * Las migraciones, en orden. La 1 es el esquema de siempre (idempotente); las demás, lo que
 * ha ido llegando después. Se registran por fichero en `schema_version` (db/migrations.ts).
 */
export const MIGRACIONES: Migracion[] = [
  {
    version: 1,
    nombre: 'esquema-base',
    destino: 'ambos',
    up: (d, ctx) => {
      d.exec(ledgerize(ESQUEMA_BASE, ctx.ledger));
      addMissingColumns(d);
      d.exec(ledgerize(ODDS_SNAPSHOT_SCHEMA, ctx.ledger));
      // Un trigger de congelación de una versión anterior no conoce las columnas nuevas, y
      // «IF NOT EXISTS» no lo actualizaría: se rehace si no las nombra.
      const congelada = d.prepare(`SELECT sql FROM ${masterDe('paper_bets', ctx.ledger)} WHERE type = 'trigger' AND name = 'paper_bets_congelada'`).get() as { sql: string } | undefined;
      if (congelada && !congelada.sql.includes('correlation_groups')) d.exec('DROP TRIGGER paper_bets_congelada');
      d.exec(ledgerize(PAPER_TRIGGERS, ctx.ledger));
      d.exec(ledgerize(EDGE_SIGNALS_SCHEMA, ctx.ledger));
      d.exec(ledgerize(PREDICTION_LOG_TRIGGERS, ctx.ledger));
      d.exec(ledgerize(PREMATCH_SCHEMA, ctx.ledger));
      d.exec(ledgerize(ASSESSMENT_SCHEMA, ctx.ledger));
      d.exec(ledgerize(SHADOW_SCHEMA, ctx.ledger));
      d.exec(ledgerize(ALERTS_SCHEMA, ctx.ledger));
    },
  },
  { version: 2, nombre: 'indices', destino: 'ambos', up: (d, ctx) => d.exec(ledgerize(INDICES_FASE_2, ctx.ledger)) },
  { version: 3, nombre: 'settings', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(SETTINGS_SCHEMA, ctx.ledger)) },
  { version: 4, nombre: 'ingestion_runs', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(INGESTION_RUNS_SCHEMA, ctx.ledger)) },
  { version: 5, nombre: 'sessions-y-error_log', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(SESSIONS_SCHEMA + ERROR_LOG_SCHEMA, ctx.ledger)) },
  // Fase 2C: columnas Pinnacle en fb_matches (addMissingColumns es idempotente), Elo externo,
  // bullpen (historia) y observaciones de clima (libro mayor).
  {
    version: 6,
    nombre: 'fuentes-2c',
    destino: 'ambos',
    up: (d, ctx) => {
      addMissingColumns(d);
      d.exec(ledgerize(EXTERNAL_ELO_SCHEMA, ctx.ledger));
      d.exec(ledgerize(BULLPEN_SCHEMA, ctx.ledger));
      d.exec(ledgerize(WEATHER_SCHEMA, ctx.ledger));
    },
  },
  // Fase 3: trabajos programados, política versionada (con su columna en apuestas y señales,
  // congelada) y notificaciones.
  {
    version: 7,
    nombre: 'operacion-fase-3',
    destino: 'ambos',
    up: (d, ctx) => {
      addMissingColumns(d);
      d.exec(ledgerize(SCHEDULER_SCHEMA, ctx.ledger));
      d.exec(ledgerize(POLICY_SCHEMA, ctx.ledger));
      d.exec(ledgerize(NOTIFICATIONS_SCHEMA, ctx.ledger));
      // Los triggers de congelación tienen que nombrar la columna nueva: se rehacen si no.
      for (const [tabla, trigger] of [['paper_bets', 'paper_bets_congelada'], ['edge_signals', 'edge_signals_congelada']] as const) {
        const t = d.prepare(`SELECT sql FROM ${masterDe(tabla, ctx.ledger)} WHERE type = 'trigger' AND name = ?`).get(trigger) as { sql: string } | undefined;
        if (t && !t.sql.includes('policy_version_id')) d.exec(`DROP TRIGGER ${trigger}`);
      }
      d.exec(ledgerize(PAPER_TRIGGERS, ctx.ledger));
      d.exec(ledgerize(EDGE_SIGNALS_SCHEMA, ctx.ledger));
    },
  },
  // Fase 4: serie diaria de monitorización (historia: se reconstruye de las predicciones).
  {
    version: 8,
    nombre: 'analitica-fase-4',
    destino: 'history',
    up: (d) => {
      addMissingColumns(d);
      d.exec(MONITORING_SCHEMA);
      d.exec(SIMULATION_SCHEMA);
    },
  },
  // Fase 5: seguimiento, cadencias anuladas y etiquetas de apuestas (libro mayor).
  {
    version: 9,
    nombre: 'interfaz-fase-5',
    destino: 'ledger',
    up: (d, ctx) => {
      addMissingColumns(d);
      d.exec(ledgerize(WATCHLIST_SCHEMA, ctx.ledger));
    },
  },
  // Fase 6: laboratorio de estrategias (bancos de papel con nombre y sus apuestas).
  { version: 10, nombre: 'estrategias-fase-6', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(STRATEGIES_SCHEMA, ctx.ledger)) },
  // Fase 6: bandeja (avisos con leída/no leída) e informes archivados.
  { version: 11, nombre: 'bandeja-e-informes-fase-6', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(INBOX_SCHEMA + REPORTS_SCHEMA, ctx.ledger)) },
  // Fase 8.1: la NHL en sombra (historia: se vuelve a bajar).
  { version: 12, nombre: 'nhl-sombra-fase-8', destino: 'history', up: (d) => d.exec(NHL_SCHEMA) },
  // Seguimiento: grupos de correlación en las apuestas de las estrategias (columna nueva, congelada
  // como el resto; el trigger se rehace para nombrarla). Las filas existentes no se tocan: NULL.
  {
    version: 13,
    nombre: 'grupos-estrategias',
    destino: 'ledger',
    up: (d, ctx) => {
      addMissingColumns(d);
      const t = d.prepare(`SELECT sql FROM ${masterDe('strategy_bets', ctx.ledger)} WHERE type = 'trigger' AND name = 'strategy_bets_congelada'`).get() as { sql: string } | undefined;
      if (t && !t.sql.includes('correlation_groups')) d.exec('DROP TRIGGER strategy_bets_congelada');
      d.exec(ledgerize(STRATEGIES_SCHEMA, ctx.ledger));
    },
  },
  // NHL con una segunda fuente (sportsdataverse): `final_period` pasa a admitir NULL (la fuente no dice
  // si hubo prórroga) y se añade `fuente`. SQLite no cambia un CHECK en sitio: se rehace la tabla
  // copiando las filas. Es historia (se vuelve a bajar), pero aun así no se pierde nada.
  {
    version: 14,
    nombre: 'nhl-segunda-fuente',
    destino: 'history',
    up: (d) => {
      const t = d.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'nhl_games'").get() as { sql: string } | undefined;
      if (!t) {
        d.exec(NHL_SCHEMA);
        return;
      }
      if (t.sql.includes('fuente')) return;
      d.exec('ALTER TABLE nhl_games RENAME TO nhl_games_v13');
      d.exec('DROP INDEX IF EXISTS idx_nhl_fecha');
      d.exec(NHL_SCHEMA);
      d.exec(
        `INSERT INTO nhl_games (id, season, game_type, game_date, home_id, away_id, home_name, away_name, home_goals, away_goals, final_period, fuente, ingested_at)
         SELECT id, season, game_type, game_date, home_id, away_id, home_name, away_name, home_goals, away_goals, final_period, 'nhl-api', ingested_at FROM nhl_games_v13`,
      );
      d.exec('DROP TABLE nhl_games_v13');
    },
  },
  // La UFC en sombra (seguimiento: NHL y UFC): eventos, luchadores y peleas. Historia (se vuelve a bajar).
  { version: 15, nombre: 'ufc-sombra', destino: 'history', up: (d) => d.exec(UFC_SCHEMA) },
  // La NHL publicada: equipos y próximos (historia) y su registro de predicciones (libro mayor), con
  // los mismos triggers que los otros cinco. Dos migraciones porque van a ficheros distintos.
  { version: 16, nombre: 'nhl-publicada', destino: 'history', up: (d) => d.exec(NHL_PUBLICADA_SCHEMA) },
  { version: 17, nombre: 'nhl-registro', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(NHL_REGISTRO_SCHEMA + NHL_LOG_TRIGGERS, ctx.ledger)) },
  // La UFC publicada, igual que la NHL: próximas peleas (historia) y registro de predicciones (libro mayor).
  { version: 18, nombre: 'ufc-publicada', destino: 'history', up: (d) => d.exec(UFC_PUBLICADA_SCHEMA) },
  { version: 19, nombre: 'ufc-registro', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(UFC_REGISTRO_SCHEMA + UFC_LOG_TRIGGERS, ctx.ledger)) },
  // odds_quote_state al libro mayor (lote B, B2): apunta a odds_snapshots y un fetch-data la perdía.
  {
    version: 20,
    nombre: 'quote-state-al-ledger',
    destino: 'ledger',
    up: (d, ctx) => {
      d.exec(ledgerize(QUOTE_STATE_SCHEMA, ctx.ledger));
      if (ctx.ledger === 'main') return;
      const enMain = (d.prepare("SELECT COUNT(*) AS n FROM main.sqlite_master WHERE type = 'table' AND name = 'odds_quote_state'").get() as { n: number }).n;
      if (enMain) {
        d.exec(`INSERT OR REPLACE INTO ${ctx.ledger}.odds_quote_state SELECT * FROM main.odds_quote_state`);
        d.exec('DROP TABLE main.odds_quote_state');
      }
    },
  },
  // strategy_bets.policy_version_id (lote C, C5): la versión de la política con la que se apostó,
  // como en paper_bets. ALTER TABLE sobre una tabla con triggers de solo-lectura es válido.
  {
    version: 21,
    nombre: 'strategy-bets-politica',
    destino: 'ledger',
    up: (d, ctx) => {
      const tabla = ctx.ledger === 'main' ? 'strategy_bets' : `${ctx.ledger}.strategy_bets`;
      const existe = (d.prepare(`SELECT COUNT(*) AS n FROM ${ctx.ledger === 'main' ? '' : `${ctx.ledger}.`}sqlite_master WHERE type = 'table' AND name = 'strategy_bets'`).get() as { n: number }).n;
      if (!existe) return;
      const cols = (d.prepare(`PRAGMA ${ctx.ledger === 'main' ? '' : `${ctx.ledger}.`}table_info(strategy_bets)`).all() as { name: string }[]).map((c) => c.name);
      if (!cols.includes('policy_version_id')) d.exec(`ALTER TABLE ${tabla} ADD COLUMN policy_version_id INTEGER`);
    },
  },
  // sessions.huella (lote H, H2): la entrada con la que se abrió cada sesión. Las de antes quedan
  // sin huella y no entran: tras actualizar, hay que entrar una vez.
  {
    version: 22,
    nombre: 'sesiones-huella',
    destino: 'ledger',
    up: (d, ctx) => {
      const prefijo = ctx.ledger === 'main' ? '' : `${ctx.ledger}.`;
      const existe = (d.prepare(`SELECT COUNT(*) AS n FROM ${prefijo}sqlite_master WHERE type = 'table' AND name = 'sessions'`).get() as { n: number }).n;
      if (!existe) return;
      const cols = (d.prepare(`PRAGMA ${prefijo}table_info(sessions)`).all() as { name: string }[]).map((c) => c.name);
      if (!cols.includes('huella')) d.exec(`ALTER TABLE ${prefijo}sessions ADD COLUMN huella TEXT`);
    },
  },
  // «Antes del partido» con instantes, no con texto (auditoría del 17 de octubre, punto 2): ningún
  // registro, instantánea, final congelada ni apuesta se escribe en o después del inicio. Solo
  // triggers nuevos: las filas que ya hay no se tocan (las tardías se quedan, con su procedencia, y
  // la evaluación no las cuenta: prematch/tiempo.ts). IF NOT EXISTS: repetirla no cambia nada.
  { version: 23, nombre: 'prepartido-con-instantes', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(TRIGGERS_PREPARTIDO, ctx.ledger)) },
  // Lo que la ingesta encontró raro en una fuente y qué hizo con ello (auditoría del 17 de octubre,
  // punto 4): filas cortadas, columnas corridas, partidos repetidos. En la historia, que se
  // reconstruye: cada ingesta reescribe las de su fichero. IF NOT EXISTS: repetirla no cambia nada.
  { version: 24, nombre: 'ingest-anomalias', destino: 'history', up: (d) => d.exec(INGEST_ANOMALIAS_SCHEMA) },
  // ingestion_runs.metrics (auditoría del 17 de octubre, punto 5): lo que midió cada ejecución, en
  // JSON. Las de antes se quedan sin él. Comprueba la columna antes: repetirla no cambia nada.
  {
    version: 25,
    nombre: 'ingestion-runs-metricas',
    destino: 'ledger',
    up: (d, ctx) => {
      const prefijo = ctx.ledger === 'main' ? '' : `${ctx.ledger}.`;
      const cols = (d.prepare(`PRAGMA ${prefijo}table_info(ingestion_runs)`).all() as { name: string }[]).map((c) => c.name);
      if (cols.length && !cols.includes('metrics')) d.exec(`ALTER TABLE ${prefijo}ingestion_runs ADD COLUMN metrics TEXT`);
    },
  },
  // ufc_fights.sin_ficha (auditoría del 17 de octubre, punto 6): por qué una pelea no tiene id de
  // luchador cuando no es ambigua. Con la ingesta de antes, NULL y no ambigua solo podía ser eso, así
  // que se rellena; si además era ambigua, lo dirá la próxima ingesta (el archivo se rehace entero).
  {
    version: 26,
    nombre: 'ufc-sin-ficha',
    destino: 'history',
    up: (d) => {
      const cols = (d.prepare('PRAGMA table_info(ufc_fights)').all() as { name: string }[]).map((c) => c.name);
      if (!cols.length || cols.includes('sin_ficha')) return;
      d.exec('ALTER TABLE ufc_fights ADD COLUMN sin_ficha INTEGER NOT NULL DEFAULT 0');
      d.exec('UPDATE ufc_fights SET sin_ficha = 1 WHERE (luchador_a IS NULL OR luchador_b IS NULL) AND ambigua = 0');
    },
  },
  // Los interruptores de Ajustes y los ajustes del usuario, al libro mayor (revisión data-guardian del
  // 29 de octubre; db/tables.ts, CLAVES_LEDGER). Lo que ya hubiera en la meta de la historia pasa a
  // settings sin pisar lo que el libro mayor tenga. La copia de meta se queda, dormida (getMeta ya lee
  // el libro mayor): si se restaura un libro mayor de antes de esta migración, vuelve a correr y la
  // recupera. Borrarla la perdía, y en la disposición partida el borrado y la copia van en ficheros
  // distintos. Repetirla no cambia nada.
  {
    version: 27,
    nombre: 'ajustes-al-ledger',
    destino: 'ledger',
    up: (d, ctx) => {
      const settings = ctx.ledger === 'main' ? 'settings' : `${ctx.ledger}.settings`;
      const hayMeta = (d.prepare("SELECT COUNT(*) AS n FROM main.sqlite_master WHERE type = 'table' AND name = 'meta'").get() as { n: number }).n;
      if (!hayMeta) return;
      const ahora = new Date().toISOString();
      // Lista fija, como toda migración: CLAVES_RECUPERABLES (db/tables.ts) tiene que decir lo mismo, y una
      // clave nueva pide una migración nueva (anulacionesLedger.test.ts lo comprueba).
      for (const clave of ['features.anulaciones', 'ajustes.usuario']) {
        d.prepare(`INSERT OR IGNORE INTO ${settings} (key, value, updated_at) SELECT key, value, ? FROM main.meta WHERE key = ?`).run(ahora, clave);
      }
    },
  },
  // Los alias de los clubes de fútbol (nocturno «Datos», docs/plans/nocturno-datos.md): en la historia,
  // se llenan en la próxima ingesta de football-data. IF NOT EXISTS: repetirla no cambia nada.
  { version: 28, nombre: 'fb-team-aliases', destino: 'history', up: (d) => d.exec(FB_TEAM_ALIASES_SCHEMA) },
  // Rediseño de noviembre: la moneda de cada apuesta (bets.currency, columna nueva; las de antes
  // quedan NULL) y las estimaciones guardadas (FAV-3, tabla nueva). addMissingColumns hace falta
  // aquí: solo corre dentro de migraciones, y las que lo llaman ya están aplicadas en las bases que
  // existen (revisión data-guardian). El esquema del seguimiento es idempotente (CREATE IF NOT EXISTS).
  {
    version: 29,
    nombre: 'moneda-y-estimaciones-guardadas',
    destino: 'ledger',
    up: (d, ctx) => {
      addMissingColumns(d);
      d.exec(ledgerize(WATCHLIST_SCHEMA, ctx.ledger));
    },
  },
  // Revisión del PR 17 (E3/E5): la nota de cada estimación guardada (dato personal, editable; la
  // instantánea a la que apunta no se toca) y la instantánea a la que se enlaza una apuesta. Solo
  // columnas nuevas: lo de antes queda NULL (sin nota, sin enlazar).
  { version: 30, nombre: 'notas-y-apuestas-enlazadas', destino: 'ledger', up: (d) => addMissingColumns(d) },
  // Revisión del PR 17 (G3): la cola de avisos aplazados por las horas de silencio. Tabla nueva; el
  // esquema de notificaciones es idempotente (CREATE IF NOT EXISTS).
  { version: 31, nombre: 'avisos-aplazados', destino: 'ledger', up: (d, ctx) => d.exec(ledgerize(NOTIFICATIONS_SCHEMA, ctx.ledger)) },
  // Seguimiento del PR #18 (G): la cola de aplazados cuenta los intentos sin éxito y guarda el último
  // error, para reintentar con espera y descartar con su nota en vez de dar por enviado lo que nadie
  // aceptó. Columnas nuevas, con valor por defecto: aditivo e idempotente.
  { version: 32, nombre: 'intentos-de-avisos', destino: 'ledger', up: (d) => addMissingColumns(d) },
  // Propuesta 7 del 30-nov: la hora del partido de cada apuesta personal (instante UTC), para contar lo
  // pendiente en el día de su partido sin enlace a una instantánea. Columna nueva y NULL en las de antes
  // (no se les supone ninguna hora): aditivo e idempotente.
  { version: 33, nombre: 'hora-del-partido-en-apuestas', destino: 'ledger', up: (d) => addMissingColumns(d) },
];

export function aplicarPragmas(d: DatabaseSync, schemas: string[]): void {
  for (const s of schemas) {
    d.exec(`PRAGMA ${s}.journal_mode = WAL;`);
    // El libro mayor con FULL (lote B, B5): NORMAL con WAL aguanta que caiga el proceso, pero un
    // corte de luz puede perder los últimos commits, y ahí van las apuestas. La historia se
    // reconstruye: NORMAL.
    const libroMayor = s === 'ledger' || LAYOUT === 'single';
    d.exec(`PRAGMA ${s}.synchronous = ${libroMayor ? 'FULL' : 'NORMAL'};`);
  }
  d.exec('PRAGMA busy_timeout = 5000;');
  d.exec('PRAGMA foreign_keys = ON;');
}

/** Abre según la disposición, parte la base antigua si hace falta, y migra. Para getDb y para `db:migrate`. */
export function abrirBase(opts: { reintentar?: boolean; log?: (m: string) => void } = {}): DatabaseSync {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (LAYOUT === 'split' && hayQuePartir(LEGACY_DB_PATH, HISTORY_DB_PATH, LEDGER_DB_PATH)) {
    const r = partirBase(LEGACY_DB_PATH, HISTORY_DB_PATH, LEDGER_DB_PATH);
    opts.log?.(`Base partida en dos: ${r.tablasHistory.length} tablas en history.db, ${r.tablasLedger.length} en ledger.db (${r.settingsCopiadas} claves de estado). El original queda en ${r.original}.`);
    for (const f of r.apartados) opts.log?.(`Apartado sin borrar: ${f}`);
  }
  if (LAYOUT === 'split') comprobarLibroMayor(opts.log);
  const d = new DatabaseSync(rutaPrincipal());
  if (LAYOUT === 'split') d.exec(`ATTACH '${LEDGER_DB_PATH.replace(/'/g, "''")}' AS ledger`);
  aplicarPragmas(d, LAYOUT === 'split' ? ['main', 'ledger'] : ['main']);
  const ctx = { ledger: LEDGER_SCHEMA } as const;
  migrar(d, 'main', 'history', MIGRACIONES, { ...ctx, fichero: 'history' }, opts);
  if (LAYOUT === 'split') migrar(d, 'ledger', 'ledger', MIGRACIONES, { ...ctx, fichero: 'ledger' }, opts);
  else migrar(d, 'main', 'ledger', MIGRACIONES.filter((m) => m.destino === 'ledger'), { ...ctx, fichero: 'ledger' }, opts);
  if (LAYOUT === 'split' && !fs.existsSync(LEDGER_MARCA_PATH)) {
    fs.writeFileSync(LEDGER_MARCA_PATH, `libro mayor creado por la app el ${new Date().toISOString()}\n`);
  }
  return d;
}

/**
 * Sin `ledger.db` pero con la marca de que lo hubo, NO se arranca con uno vacío (lote B, B4):
 * las apuestas, el registro de predicciones y los precios observados estarían perdidos y la app
 * seguiría como si nada. `LEDGER_NUEVO=si` empieza uno nuevo a sabiendas.
 */
function comprobarLibroMayor(log?: (m: string) => void): void {
  // Un ledger.db de 0 bytes existe, pero no es un libro mayor: cuenta como que falta.
  if (fs.existsSync(LEDGER_DB_PATH) && fs.statSync(LEDGER_DB_PATH).size > 0) return;
  const huellas = huellasDeLibroMayor();
  if (huellas.length === 0) return;
  // Un tennis.db sin partir (con datos, o con su WAL): el libro mayor puede seguir DENTRO de él
  // (revisiones de data-guardian del 12 de octubre). Se parte con un comando de la app, que mira
  // si la base está abierta y aparta cada fichero con sus laterales; nunca con un `mv` a mano.
  const legado = path.basename(LEGACY_DB_PATH);
  const legadoConDatos = huellas.includes(legado);
  const walDelLegado = huellas.includes(`${legado}-wal`);
  const partir =
    '      npm run db:migrate -- --partir-legado\n' +
    `      (aparta ${path.basename(HISTORY_DB_PATH)}, que se reconstruye, sin borrarlo, y parte ${legado})`;
  const walSuelto = `  · ${legado}-wal lleva commits y ${legado} está vacío: no lo borres ni abras ${legado} (SQLite lo descartaría). Recuperarlo es a mano.`;
  if (process.env.LEDGER_NUEVO?.trim().toLowerCase() === 'si') {
    if (legadoConDatos || walDelLegado) {
      throw new Error(
        `LEDGER_NUEVO=si no se acepta con un ${legado} sin partir al lado (${LEGACY_DB_PATH}): tu libro mayor puede estar dentro.\n` +
          `${legadoConDatos ? `  · Para partirlo, con el servidor parado:\n${partir}` : walSuelto}\n` +
          `  · Si de verdad no lo quieres, renómbralo tú (no lo borres) y vuelve a intentarlo.`,
      );
    }
    log?.('LEDGER_NUEVO=si: se empieza un libro mayor nuevo a sabiendas (el anterior no está).');
    // SQLite descartaría el WAL huérfano al abrir el nuevo: se aparta antes, con sus commits.
    for (const f of apartarLateralesHuerfanos(LEDGER_DB_PATH)) log?.(`Apartado sin borrar: ${f}`);
    fs.rmSync(LEDGER_MARCA_PATH, { force: true });
    return;
  }
  // Solo tennis.db: el libro mayor está ahí. Con más huellas (una copia, la marca que dejó la app, un
  // WAL…) pudo haber otro MÁS NUEVO después, y partir tennis.db pondría el viejo en su sitio.
  if (legadoConDatos && huellas.every((h) => h === legado || h === `${legado}-wal`)) {
    throw new Error(
      `Falta ${LEDGER_DB_PATH} y hay un ${legado} sin partir (${huellas.join(', ')}): tu libro mayor sigue DENTRO de ${LEGACY_DB_PATH} (apuestas, registro de predicciones, precios observados).\n` +
        '  No se arranca con uno vacío; tampoco empieces uno nuevo: lo dejarías ahí.\n' +
        `  · Para partirlo, con el servidor parado:\n${partir}`,
    );
  }
  const copia = copiaMasNueva();
  const fecha = (f: string) => fs.statSync(f).mtime.toISOString().slice(0, 16).replace('T', ' ');
  throw new Error(
    `Falta ${LEDGER_DB_PATH} y hay huellas de que aquí hubo un libro mayor (${huellas.join(', ')}): apuestas, registro de predicciones, precios observados.\n` +
      '  No se arranca con uno vacío.\n' +
      `  · Para recuperarlo:  npm run restore   (lista las copias; npm run restore -- <fichero> --confirmar)${copia ? `; la más nueva es de ${fecha(copia)}` : ''}\n` +
      (legadoConDatos
        ? `  · Hay además un ${legado} sin partir, modificado el ${fecha(LEGACY_DB_PATH)}. Solo si tu libro mayor es ese (y no ${copia ? 'el de una copia más nueva' : 'uno posterior que se perdió'}), con el servidor parado:\n${partir}`
        : walDelLegado
          ? walSuelto
          : '  · Para empezar uno nuevo A SABIENDAS:  LEDGER_NUEVO=si npm run dev'),
  );
}

/** La copia más nueva de la carpeta de copias, o null. */
function copiaMasNueva(): string | null {
  try {
    const dir = directorioCopias();
    const copias = fs.readdirSync(dir).filter((f) => PATRON_COPIA.test(f)).map((f) => path.join(dir, f));
    return copias.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Lo que dice que aquí HUBO un libro mayor: la marca, y también lo que la marca no cubre (revisión
 * de data-guardian, 12 de octubre): su WAL, una restauración o una partición a medias, un
 * tennis.db antiguo sin partir y las copias de la carpeta de copias. Con la marca fuera de git,
 * una instalación que la pierde en un `git pull` y luego pierde ledger.db antes de abrir la base
 * sigue protegida. Un clon nuevo no tiene ninguna. Una carpeta que no se deja leer cuenta como
 * huella: no saber si hay copias no es lo mismo que saber que no las hay.
 */
function huellasDeLibroMayor(): string[] {
  const huellas: string[] = [];
  const leer = (dir: string): string[] => {
    try {
      return fs.readdirSync(dir);
    } catch (e) {
      const codigo = (e as NodeJS.ErrnoException).code;
      if (codigo !== 'ENOENT') huellas.push(`no se pudo leer ${dir} (${codigo ?? 'error'})`);
      return [];
    }
  };
  const bytes = (f: string) => {
    try {
      return fs.statSync(f).size;
    } catch {
      return 0;
    }
  };
  const nombre = path.basename(LEDGER_DB_PATH);
  const legado = path.basename(LEGACY_DB_PATH);
  if (fs.existsSync(LEDGER_MARCA_PATH)) huellas.push(path.basename(LEDGER_MARCA_PATH));
  // Un WAL de 0 bytes no lleva commits: lo deja cualquier lectura de una base en WAL (el doctor, al
  // comparar). Contarlo bloquearía con una explicación falsa.
  if (bytes(`${LEDGER_DB_PATH}-wal`) > 0) huellas.push(`${nombre}-wal`);
  // Un tennis.db sin partir: si hubiera que partirlo, abrirBase ya lo habría hecho antes de llegar
  // aquí. Uno de 0 bytes no tiene nada (la misma regla que un ledger.db de 0 bytes), pero su WAL sí
  // puede tener commits.
  if (fs.existsSync(LEGACY_DB_PATH) && fs.statSync(LEGACY_DB_PATH).size > 0) huellas.push(legado);
  if (bytes(`${LEGACY_DB_PATH}-wal`) > 0) huellas.push(`${legado}-wal`);
  const dir = path.dirname(LEDGER_DB_PATH);
  for (const f of leer(dir)) {
    if (f.startsWith(`${nombre}.antes-de-restaurar-`) || f === `${nombre}.restaurando` || f.startsWith(`${legado}.pre-split-`)) huellas.push(f);
    // Un WAL apartado (al restaurar, al empezar uno nuevo, al partir) con commits dentro.
    else if (f.startsWith(`${nombre}-wal.huerfano-`) && bytes(path.join(dir, f)) > 0) huellas.push(f);
  }
  const copias = directorioCopias();
  const copia = leer(copias).find((f) => PATRON_COPIA.test(f));
  if (copia) huellas.push(`una copia en ${copias} (${copia})`);
  return huellas;
}

export function getDb(): DatabaseSync {
  if (db) return db;
  db = abrirBase({ log: (m) => process.stdout.write(`${m}\n`) });
  // Los interruptores apagados desde Ajustes se guardan en la base (features.anulaciones, en el libro
  // mayor): con la base abierta, cualquier proceso los ve, no solo el servidor (features.ts, lectorPorDefecto).
  lectorPorDefecto(getMeta);
  return db;
}

/** Para los tests que necesitan otra conexión o cerrar la actual. */
export function cerrarDb(): void {
  db?.close();
  db = null;
}

/** El esquema de siempre: todas las tablas, idempotente. Pasa por `ledgerize` antes de ejecutarse. */
export const ESQUEMA_BASE = `
    CREATE TABLE IF NOT EXISTS players (
      id        INTEGER NOT NULL,
      tour      TEXT NOT NULL,
      name      TEXT NOT NULL,
      hand      TEXT,
      country   TEXT,
      birthdate TEXT,
      PRIMARY KEY (tour, id)
    );

    CREATE TABLE IF NOT EXISTS matches (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      tour         TEXT NOT NULL,
      tourney_id   TEXT,
      tourney_name TEXT,
      tourney_date TEXT NOT NULL,
      surface      TEXT,
      level        TEXT,
      round        TEXT,
      best_of      INTEGER,
      winner_id    INTEGER NOT NULL,
      loser_id     INTEGER NOT NULL,
      score        TEXT,
      -- Official ranking of each player AT THE TIME of the match. Kept so the
      -- backtest can score a "higher-ranked player wins" baseline honestly.
      winner_rank  INTEGER,
      loser_rank   INTEGER,
      w_ace INTEGER, w_df INTEGER, w_svpt INTEGER, w_1stIn INTEGER,
      w_1stWon INTEGER, w_2ndWon INTEGER, w_bpSaved INTEGER, w_bpFaced INTEGER,
      l_ace INTEGER, l_df INTEGER, l_svpt INTEGER, l_1stIn INTEGER,
      l_1stWon INTEGER, l_2ndWon INTEGER, l_bpSaved INTEGER, l_bpFaced INTEGER,
      -- Closing decimal odds for the winner / loser, when the source carries
      -- them (tennis-data.co.uk does; TML does not). Historical odds are what
      -- make it possible to ask whether the model beats the market at all --
      -- see the --market flag of the backtest script.
      w_odds REAL, l_odds REAL
    );
    CREATE INDEX IF NOT EXISTS idx_matches_tour_date ON matches (tour, tourney_date);
    CREATE INDEX IF NOT EXISTS idx_matches_winner ON matches (tour, winner_id);
    CREATE INDEX IF NOT EXISTS idx_matches_loser  ON matches (tour, loser_id);
    -- Surface appended so the per-player+surface lookups (surface record,
    -- tournament history, head-to-head) can be served by a MULTI-INDEX OR
    -- instead of scanning every match of that tour. Measured on 62k ATP
    -- matches: getSurfaceRecord 96 ms → 0.1 ms, getTournamentHistory 180 ms →
    -- 0.1 ms, a full prediction 612 ms → ~5 ms. Without these, a tournament page
    -- with 30 matches spends ~18 s building predictions.
    CREATE INDEX IF NOT EXISTS idx_matches_w_surface ON matches (tour, winner_id, surface);
    CREATE INDEX IF NOT EXISTS idx_matches_l_surface ON matches (tour, loser_id, surface);

    CREATE TABLE IF NOT EXISTS player_ratings (
      player_id      INTEGER NOT NULL,
      tour           TEXT NOT NULL,
      overall        REAL NOT NULL,
      hard           REAL NOT NULL,
      clay           REAL NOT NULL,
      grass          REAL NOT NULL,
      matches_played INTEGER NOT NULL,
      last_date      TEXT,
      PRIMARY KEY (tour, player_id)
    );

    -- Official ATP/WTA ranking snapshots (source: Sackmann rankings files).
    -- Only the most recent snapshot per player is kept.
    CREATE TABLE IF NOT EXISTS player_rankings (
      player_id     INTEGER NOT NULL,
      tour          TEXT NOT NULL,
      rank          INTEGER NOT NULL,
      points        INTEGER,
      ranking_date  TEXT NOT NULL,
      PRIMARY KEY (tour, player_id)
    );
    CREATE INDEX IF NOT EXISTS idx_rankings_rank ON player_rankings (tour, rank);

    CREATE TABLE IF NOT EXISTS upcoming_matches (
      id              TEXT PRIMARY KEY,
      tour            TEXT NOT NULL,
      tournament_id   TEXT,
      tournament_name TEXT,
      surface         TEXT,
      commence_time   TEXT,
      p1_name         TEXT NOT NULL,
      p2_name         TEXT NOT NULL,
      p1_id           INTEGER,
      p2_id           INTEGER,
      p1_odds         REAL,
      p2_odds         REAL,
      books           INTEGER DEFAULT 0,
      source          TEXT,
      updated_at      TEXT
    );

    -- ------------------------------------------------------------------
    -- The app's own track record.
    --
    -- Every prediction shown for an upcoming match is stored here the FIRST
    -- time it is served, and never rewritten afterwards: that is the number
    -- the user actually saw before the match was played, so it can be scored
    -- honestly later. Once the real result lands in the matches table (on the
    -- next update-data run), the row is resolved with the actual winner.
    --
    -- This is deliberately NOT cleared by resetData(): re-ingesting the
    -- history must not erase the record of how the model has been doing.
    -- ------------------------------------------------------------------
    CREATE TABLE IF NOT EXISTS prediction_log (
      -- Stable identity of the fixture, independent of the odds-feed event id
      -- (which changes between providers/refreshes): tour|loId|hiId|YYYYMMDD.
      match_key       TEXT PRIMARY KEY,
      tour            TEXT NOT NULL,
      upcoming_id     TEXT,
      tournament_name TEXT,
      surface         TEXT,
      commence_time   TEXT,
      p1_id           INTEGER NOT NULL,
      p2_id           INTEGER NOT NULL,
      p1_name         TEXT,
      p2_name         TEXT,
      -- Model probability that p1 wins, exactly as displayed.
      prob1           REAL NOT NULL,
      -- Vig-free market probability for p1 at that moment (null without odds),
      -- so the model can be scored against the market on the same matches.
      market_prob1    REAL,
      reliability     TEXT,
      predicted_at    TEXT NOT NULL,
      -- Filled in when the real result arrives:
      winner_id       INTEGER,
      match_id        INTEGER,
      resolved_at     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_predlog_tour ON prediction_log (tour, resolved_at);

    -- ==================================================================
    -- BASKETBALL
    --
    -- Separate tables rather than a shared "sport" abstraction over the
    -- tennis ones. The two sports disagree on exactly the fields a model
    -- cares about: basketball has a home court and a score margin worth
    -- modelling and no surface; tennis is the reverse. One schema over both
    -- would make every column nullable and every query conditional. The
    -- pieces that genuinely generalise (market maths, reliability, the
    -- prediction log) are reused as-is.
    -- ==================================================================
    CREATE TABLE IF NOT EXISTS bb_teams (
      id           TEXT NOT NULL,   -- slug, unique within the league
      league       TEXT NOT NULL,
      name         TEXT NOT NULL,
      abbreviation TEXT,
      location     TEXT,
      conference   TEXT,
      division     TEXT,
      logo         TEXT,
      PRIMARY KEY (league, id)
    );

    CREATE TABLE IF NOT EXISTS bb_games (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      league     TEXT NOT NULL,
      season     INTEGER NOT NULL,
      game_date  TEXT NOT NULL,     -- YYYYMMDD
      home_id    TEXT NOT NULL,
      away_id    TEXT NOT NULL,
      home_pts   INTEGER NOT NULL,
      away_pts   INTEGER NOT NULL,
      -- Neutral venue (finals, cup ties, the 2020 bubble): the home-court
      -- bonus must NOT be applied to these, and ~5% of games are like this.
      neutral    INTEGER DEFAULT 0,
      is_playoff INTEGER DEFAULT 0,
      overtimes  INTEGER,
      UNIQUE (league, game_date, home_id, away_id)
    );
    CREATE INDEX IF NOT EXISTS idx_bb_games_date ON bb_games (league, game_date);
    -- Per-team lookups, as two indexed halves (same reason as the tennis
    -- indexes: an OR over two columns lets SQLite pick a full scan).
    CREATE INDEX IF NOT EXISTS idx_bb_games_home ON bb_games (league, home_id, game_date);
    CREATE INDEX IF NOT EXISTS idx_bb_games_away ON bb_games (league, away_id, game_date);

    CREATE TABLE IF NOT EXISTS bb_team_ratings (
      team_id       TEXT NOT NULL,
      league        TEXT NOT NULL,
      elo           REAL NOT NULL,
      games_played  INTEGER NOT NULL,
      last_date     TEXT,
      ppg           REAL,
      papg          REAL,
      PRIMARY KEY (league, team_id)
    );

    -- The basketball track record. Same contract as prediction_log (written
    -- before the game, never rewritten, survives re-ingestion) but with TEXT team
    -- ids, which is why it is a separate table rather than a nullable column
    -- bolted onto the tennis one.
    CREATE TABLE IF NOT EXISTS bb_prediction_log (
      game_key      TEXT PRIMARY KEY,   -- league|home|away|YYYYMMDD
      league        TEXT NOT NULL,
      upcoming_id   TEXT,
      commence_time TEXT,
      home_id       TEXT NOT NULL,
      away_id       TEXT NOT NULL,
      home_name     TEXT,
      away_name     TEXT,
      prob_home     REAL NOT NULL,
      market_prob_home REAL,
      -- What the model expected the margin to be, so spread accuracy is
      -- measurable after the fact and not just the moneyline.
      predicted_margin REAL,
      reliability   TEXT,
      predicted_at  TEXT NOT NULL,
      -- Filled in once the real result arrives:
      home_pts      INTEGER,
      away_pts      INTEGER,
      game_id       INTEGER,
      resolved_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bb_predlog ON bb_prediction_log (league, resolved_at);

    CREATE TABLE IF NOT EXISTS bb_upcoming (
      id            TEXT PRIMARY KEY,
      league        TEXT NOT NULL,
      commence_time TEXT,
      home_name     TEXT NOT NULL,
      away_name     TEXT NOT NULL,
      home_id       TEXT,
      away_id       TEXT,
      home_odds     REAL,
      away_odds     REAL,
      books         INTEGER DEFAULT 0,
      source        TEXT,
      updated_at    TEXT
    );

    -- ==================================================================
    -- FOOTBALL (soccer)
    --
    -- Its own tables, like basketball. The distinguishing feature is the
    -- DRAW: roughly a quarter of matches end level, so the result is a
    -- three-way outcome and the result column is stored rather than derived
    -- from a comparison. Goals are kept because in a low-scoring sport the goal
    -- distribution IS the model: 1X2, over/under and both-teams-to-score all
    -- come out of it, which is also what keeps those markets consistent.
    -- ==================================================================
    CREATE TABLE IF NOT EXISTS fb_teams (
      id     TEXT NOT NULL,
      league TEXT NOT NULL,
      name   TEXT NOT NULL,
      PRIMARY KEY (league, id)
    );

    CREATE TABLE IF NOT EXISTS fb_matches (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      league     TEXT NOT NULL,
      season     INTEGER NOT NULL,
      match_date TEXT NOT NULL,
      home_id    TEXT NOT NULL,
      away_id    TEXT NOT NULL,
      home_goals INTEGER NOT NULL,
      away_goals INTEGER NOT NULL,
      result     TEXT NOT NULL,   -- H | D | A
      -- Closing 1X2 odds where the source has them, so the model can be scored
      -- against the market on identical matches.
      odds_home  REAL, odds_draw REAL, odds_away REAL,
      -- Half-time score, from openfootball. Stored and NOT yet modelled: it is the
      -- one piece of data that would make "wins either half" — a market this app's
      -- reader actually bets — possible rather than invented. Ingesting it now means
      -- the history is there whenever that gets measured, instead of starting from
      -- zero the day someone wants it.
      ht_home_goals INTEGER, ht_away_goals INTEGER,
      UNIQUE (league, match_date, home_id, away_id)
    );
    CREATE INDEX IF NOT EXISTS idx_fb_date ON fb_matches (league, match_date);
    CREATE INDEX IF NOT EXISTS idx_fb_home ON fb_matches (league, home_id, match_date);
    CREATE INDEX IF NOT EXISTS idx_fb_away ON fb_matches (league, away_id, match_date);

    CREATE TABLE IF NOT EXISTS fb_team_ratings (
      team_id         TEXT NOT NULL,
      league          TEXT NOT NULL,
      elo             REAL NOT NULL,
      matches_played  INTEGER NOT NULL,
      last_date       TEXT,
      gf              REAL,
      ga              REAL,
      PRIMARY KEY (league, team_id)
    );

    -- ------------------------------------------------------------------
    -- Football squads.
    --
    -- The one thing the team model provably cannot see. Elo, goals and the
    -- calendar were all measured and none of them knew whether the striker was
    -- playing; this table is what makes that answerable. Per player: how much he
    -- plays, how much attacking output he produces per 90 minutes, and whether he
    -- is currently injured or suspended.
    --
    -- Deliberately NOT wiped by resetData(): squads survive a re-ingestion of
    -- results, and the availability flags are the freshest thing in the app.
    -- ------------------------------------------------------------------
    CREATE TABLE IF NOT EXISTS fb_players (
      id            TEXT NOT NULL,     -- source id, unique within the league
      league        TEXT NOT NULL,
      team_id       TEXT NOT NULL,
      name          TEXT NOT NULL,
      position      TEXT NOT NULL,     -- GK | DEF | MID | FWD
      minutes       INTEGER NOT NULL DEFAULT 0,
      starts        INTEGER NOT NULL DEFAULT 0,
      -- Expected goal involvements (goals + assists) per 90 minutes. The
      -- player-specific quantity the attack side of the model is built on.
      xgi90         REAL,
      goals         INTEGER NOT NULL DEFAULT 0,
      assists       INTEGER NOT NULL DEFAULT 0,
      -- Tarjetas de la temporada. La fuente las publica y nada las leía; son la base
      -- del mercado de tarjetas del jugador y, sumadas, del total del equipo — que es
      -- la única vía a un modelo de tarjetas sin cuotas ni CSV de football-data.
      yellow_cards  INTEGER NOT NULL DEFAULT 0,
      red_cards     INTEGER NOT NULL DEFAULT 0,
      -- Availability as the source reports it right now.
      status        TEXT,              -- a | d | i | s | u
      chance_next   INTEGER,           -- 0..100, NULL when the source says nothing
      news          TEXT,
      season        TEXT,
      updated_at    TEXT,
      PRIMARY KEY (league, id)
    );
    CREATE INDEX IF NOT EXISTS idx_fb_players_team ON fb_players (league, team_id, minutes DESC);

    -- =====================================================================
    -- LATENCIA DEL ESCÁNER DE LÍNEAS
    -- =====================================================================
    -- Una fila por medición y por ETAPA. Separadas y no un total, porque un total
    -- no se puede accionar: si tardas ocho minutos, lo único que importa es en cuál
    -- de los cuatro tramos se van, y son tramos con dueños distintos —la cadencia
    -- de sondeo, nuestro parseo, nuestra API, el navegador—.
    CREATE TABLE IF NOT EXISTS latency_samples (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      -- 'origen' | 'ingesta' | 'servidor' | 'cliente'
      stage         TEXT NOT NULL,
      ms            REAL NOT NULL,
      sport         TEXT,
      fixture_id    TEXT,
      -- Contexto para poder cortar por él: minutos que faltaban para el inicio.
      minutes_to_start REAL,
      observed_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_latency_stage ON latency_samples (stage, observed_at DESC);

    -- Cuándo dijo la CASA que publicó este precio, no cuándo lo leímos nosotros.
    -- Es el único ancla real del reloj: sin él, «latencia» solo puede medir el
    -- tiempo dentro de nuestra propia máquina, que es la parte que menos tarda.
    CREATE TABLE IF NOT EXISTS odds_freshness (
      fixture_id    TEXT NOT NULL,
      sport         TEXT NOT NULL,
      -- El last_update más reciente de entre todas las casas del evento.
      source_updated_at TEXT NOT NULL,
      fetched_at    TEXT NOT NULL,
      books         INTEGER,
      PRIMARY KEY (fixture_id, source_updated_at)
    );
    CREATE INDEX IF NOT EXISTS idx_freshness ON odds_freshness (sport, fetched_at DESC);

    -- =====================================================================
    -- NOTICIAS Y MOVIMIENTOS DE LÍNEA
    -- =====================================================================
    -- Dos tablas que existen para poder responder UNA pregunta: ¿se movió el precio
    -- antes o después de que saliera la noticia? Si se mueve antes, el mercado ya lo
    -- sabía y la noticia no es información para nadie; si se mueve después, hubo una
    -- ventana. Sin las dos marcas de tiempo esa pregunta no se puede ni plantear.
    CREATE TABLE IF NOT EXISTS fb_news (
      id            TEXT PRIMARY KEY,
      league        TEXT NOT NULL,
      team_id       TEXT,
      player_id     TEXT,              -- NULL si no se pudo emparejar con la plantilla
      player_name   TEXT NOT NULL,     -- como venía en el texto, siempre
      kind          TEXT NOT NULL,     -- lesion | sancion | rotacion | salida | ...
      play_prob     REAL NOT NULL,     -- 0..1, probabilidad de que juegue
      body_part     TEXT,
      return_date   TEXT,
      confidence    REAL NOT NULL,
      quote         TEXT NOT NULL,
      -- CUÁNDO SE PUBLICÓ la noticia, no cuándo la leímos. Son cosas distintas y la
      -- segunda no sirve para medir nada: si el script corre cada seis horas, todo
      -- parecería llegar seis horas tarde.
      published_at  TEXT NOT NULL,
      ingested_at   TEXT NOT NULL,
      source        TEXT NOT NULL,     -- 'fpl' | 'manual' | 'modelo'
      -- Cómo se extrajo: 'regla' (barato, determinista) o el id del modelo.
      extractor     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fb_news_team ON fb_news (league, team_id, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_fb_news_player ON fb_news (league, player_id);

    -- Un precio observado, con su marca de tiempo. Append-only: es una serie, y
    -- sobrescribir la fila anterior destruiría justamente lo que se quiere medir.
    CREATE TABLE IF NOT EXISTS fb_odds_history (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      fixture_id    TEXT NOT NULL,
      league        TEXT NOT NULL,
      odds_home     REAL,
      odds_draw     REAL,
      odds_away     REAL,
      books         INTEGER,
      observed_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fb_odds_hist ON fb_odds_history (fixture_id, observed_at);

    -- Alineaciones: la esperada (la que supone el modelo) y la confirmada (la que
    -- publica el club una hora antes). Se guardan las DOS, porque la diferencia entre
    -- ellas es la noticia — y porque comparar la de hoy con lo que el modelo esperaba es
    -- la única forma de saber si el modelo acierta al suponer quién juega.
    CREATE TABLE IF NOT EXISTS fb_lineups (
      fixture_id    TEXT NOT NULL,
      league        TEXT NOT NULL,
      team_id       TEXT NOT NULL,
      player_id     TEXT NOT NULL,
      -- 'esperada' = la supone el modelo · 'confirmada' = la publicó el club
      kind          TEXT NOT NULL,
      starting      INTEGER NOT NULL,  -- 1 titular, 0 suplente o fuera
      recorded_at   TEXT NOT NULL,
      PRIMARY KEY (fixture_id, team_id, player_id, kind)
    );

    CREATE TABLE IF NOT EXISTS fb_upcoming (
      id            TEXT PRIMARY KEY,
      league        TEXT NOT NULL,
      commence_time TEXT,
      home_name     TEXT NOT NULL,
      away_name     TEXT NOT NULL,
      home_id       TEXT,
      away_id       TEXT,
      odds_home     REAL,
      odds_draw     REAL,
      odds_away     REAL,
      books         INTEGER DEFAULT 0,
      source        TEXT,
      updated_at    TEXT
    );

    -- Football track record. Stores the full three-way forecast, because
    -- scoring a 1X2 prediction with a two-outcome metric would throw away the
    -- draw — the hardest part to get right.
    CREATE TABLE IF NOT EXISTS fb_prediction_log (
      match_key      TEXT PRIMARY KEY,   -- league|home|away|YYYYMMDD
      league         TEXT NOT NULL,
      upcoming_id    TEXT,
      commence_time  TEXT,
      home_id        TEXT NOT NULL,
      away_id        TEXT NOT NULL,
      home_name      TEXT,
      away_name      TEXT,
      prob_home      REAL NOT NULL,
      prob_draw      REAL NOT NULL,
      prob_away      REAL NOT NULL,
      market_prob_home REAL,
      market_prob_draw REAL,
      market_prob_away REAL,
      expected_home_goals REAL,
      expected_away_goals REAL,
      reliability    TEXT,
      predicted_at   TEXT NOT NULL,
      home_goals     INTEGER,
      away_goals     INTEGER,
      match_id       INTEGER,
      resolved_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_fb_predlog ON fb_prediction_log (league, resolved_at);

    -- ------------------------------------------------------------------
    -- Stable numeric ids for sources that don't provide any.
    --
    -- TML/Sackmann rows carry a player id, so ids survive a re-ingest for free.
    -- tennis-data.co.uk identifies players only by name ("Alcaraz C."), and
    -- handing out sequential ids per run would renumber everyone as soon as one
    -- new name appears -- silently invalidating prediction_log, which stores
    -- player ids and is meant to outlive re-ingestion. So a name keeps its id
    -- forever, recorded here and never reset.
    -- ------------------------------------------------------------------
    CREATE TABLE IF NOT EXISTS player_ids (
      tour TEXT NOT NULL,
      name TEXT NOT NULL,
      id   INTEGER NOT NULL,
      PRIMARY KEY (tour, name)
    );

    -- ==================================================================
    -- BASEBALL
    --
    -- A fourth namespace, like the other three. Prefixed bsb_ and not bb_
    -- because basketball got there first -- and CREATE TABLE IF NOT EXISTS does
    -- nothing to a table that already exists, so a clash would not have errored,
    -- it would have quietly written baseball games into the basketball table.
    -- The one table the other sports have no equivalent of is bsb_pitchers: in baseball a single announced
    -- player moves the forecast more than anything except the teams themselves,
    -- and unlike a football lineup he is known the day before.
    -- ==================================================================
    CREATE TABLE IF NOT EXISTS bsb_teams (
      id     TEXT NOT NULL,
      league TEXT NOT NULL,
      name   TEXT NOT NULL,
      PRIMARY KEY (league, id)
    );

    CREATE TABLE IF NOT EXISTS bsb_games (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      league      TEXT NOT NULL,
      season      INTEGER NOT NULL,
      game_date   TEXT NOT NULL,   -- YYYYMMDD
      -- 0 for a single game; 1 and 2 for the halves of a doubleheader. Part of
      -- the unique key, because two teams really can meet twice in one day.
      game_number INTEGER NOT NULL DEFAULT 0,
      home_id     TEXT NOT NULL,
      away_id     TEXT NOT NULL,
      home_runs   INTEGER NOT NULL,
      away_runs   INTEGER NOT NULL,
      home_sp     TEXT,
      away_sp     TEXT,
      site        TEXT,
      UNIQUE (league, game_date, game_number, home_id, away_id)
    );
    CREATE INDEX IF NOT EXISTS idx_bb_date ON bsb_games (league, game_date);
    CREATE INDEX IF NOT EXISTS idx_bb_home ON bsb_games (league, home_id, game_date);
    CREATE INDEX IF NOT EXISTS idx_bb_away ON bsb_games (league, away_id, game_date);

    CREATE TABLE IF NOT EXISTS bsb_team_ratings (
      team_id      TEXT NOT NULL,
      league       TEXT NOT NULL,
      elo          REAL NOT NULL,
      games_played INTEGER NOT NULL,
      last_date    TEXT,
      rs           REAL,
      ra           REAL,
      PRIMARY KEY (league, team_id)
    );

    -- How much each STADIUM moves the run total, measured against what the model
    -- expected there. Coors Field comes out at 1.23, Seattle at 0.90 — see
    -- baseball/parkFactors.ts for the measurement and its validation.
    CREATE TABLE IF NOT EXISTS bsb_park_factors (
      league     TEXT NOT NULL,
      site       TEXT NOT NULL,   -- Retrosheet park id, e.g. DEN02
      factor     REAL NOT NULL,
      games      INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (league, site)
    );

    -- Runs allowed, not EARNED runs: the model predicts the scoreboard, and the
    -- scoreboard does not care whose error it was.
    CREATE TABLE IF NOT EXISTS bsb_pitchers (
      id           TEXT NOT NULL,
      league       TEXT NOT NULL,
      name         TEXT NOT NULL,
      team_id      TEXT,
      starts       INTEGER NOT NULL DEFAULT 0,
      outs         INTEGER NOT NULL DEFAULT 0,
      runs_allowed INTEGER NOT NULL DEFAULT 0,
      runs_per_9   REAL,
      rating       REAL,
      last_date    TEXT,
      season       INTEGER,
      PRIMARY KEY (league, id)
    );
    CREATE INDEX IF NOT EXISTS idx_bb_pitchers_team ON bsb_pitchers (league, team_id, starts DESC);

    CREATE TABLE IF NOT EXISTS bsb_upcoming (
      id            TEXT PRIMARY KEY,
      league        TEXT NOT NULL,
      commence_time TEXT,
      home_name     TEXT NOT NULL,
      away_name     TEXT NOT NULL,
      home_id       TEXT,
      away_id       TEXT,
      home_sp       TEXT,
      away_sp       TEXT,
      odds_home     REAL,
      odds_away     REAL,
      books         INTEGER DEFAULT 0,
      source        TEXT,
      updated_at    TEXT
    );

    -- Write-once, like the other three sports': re-ingesting results must never
    -- erase the record of what the model actually said beforehand.
    CREATE TABLE IF NOT EXISTS bsb_prediction_log (
      match_key      TEXT PRIMARY KEY,   -- league|away|home|YYYYMMDD|number
      league         TEXT NOT NULL,
      upcoming_id    TEXT,
      commence_time  TEXT,
      home_id        TEXT NOT NULL,
      away_id        TEXT NOT NULL,
      home_name      TEXT,
      away_name      TEXT,
      home_sp        TEXT,
      away_sp        TEXT,
      prob_home      REAL NOT NULL,
      market_prob_home REAL,
      expected_home_runs REAL,
      expected_away_runs REAL,
      reliability    TEXT,
      predicted_at   TEXT NOT NULL,
      home_runs      INTEGER,
      away_runs      INTEGER,
      game_id        INTEGER,
      resolved_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bb_predlog ON bsb_prediction_log (league, resolved_at);

    -- ==================================================================
    -- AMERICAN FOOTBALL
    --
    -- The fifth namespace, prefixed naf_ (football owns fb_, basketball bb_,
    -- baseball bsb_). Two columns exist here that no other sport has:
    --
    --   close_spread / close_total on naf_games. This is the ONLY sport in the
    --   app with a free archive of the closing betting line on every historical
    --   game. Storing it turns "is the model any good?" from a comparison
    --   against itself into a comparison against the sharpest price in sports.
    --   Nothing in the model reads these columns -- the backtest does, and the
    --   audit checks the model never peeks at them.
    -- ==================================================================
    CREATE TABLE IF NOT EXISTS naf_teams (
      id     TEXT NOT NULL,
      league TEXT NOT NULL,
      name   TEXT NOT NULL,
      PRIMARY KEY (league, id)
    );

    CREATE TABLE IF NOT EXISTS naf_games (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      league       TEXT NOT NULL,
      season       INTEGER NOT NULL,
      week         INTEGER NOT NULL,
      game_date    TEXT NOT NULL,   -- YYYYMMDD
      home_id      TEXT NOT NULL,
      away_id      TEXT NOT NULL,
      home_points  INTEGER NOT NULL,
      away_points  INTEGER NOT NULL,
      -- 1 for a neutral site (London, the Super Bowl): no home advantage.
      neutral      INTEGER NOT NULL DEFAULT 0,
      playoff      INTEGER NOT NULL DEFAULT 0,
      -- Days since each side last played. Measured and found worthless, kept
      -- because the measurement should stay reproducible. See docs/NFL.md.
      home_rest    INTEGER,
      away_rest    INTEGER,
      -- The STARTING QUARTERBACK on each side, which nflverse fills for all
      -- 7,276 games. 52% of team-seasons start more than one quarterback, so a
      -- team rating alone silently averages a starter and his backup together
      -- and cannot move when the starter is out -- the single largest roster
      -- fact in the sport, invisible to plain Elo.
      home_qb_id   TEXT,
      away_qb_id   TEXT,
      home_qb_name TEXT,
      away_qb_name TEXT,
      -- Conditions. Wind is the one that matters for scoring; the roof column
      -- says whether it can matter at all (indoors wind is absent, not zero, and
      -- that difference is why these are nullable).
      roof         TEXT,
      temp         REAL,
      wind         REAL,
      -- Closing line, home-positive. Backtest only, never the model.
      close_spread REAL,
      close_total  REAL,
      close_ml_home REAL,
      close_ml_away REAL,
      UNIQUE (league, season, week, home_id, away_id)
    );
    CREATE INDEX IF NOT EXISTS idx_naf_date ON naf_games (league, game_date);
    CREATE INDEX IF NOT EXISTS idx_naf_home ON naf_games (league, home_id, game_date);
    CREATE INDEX IF NOT EXISTS idx_naf_away ON naf_games (league, away_id, game_date);

    CREATE TABLE IF NOT EXISTS naf_team_ratings (
      team_id      TEXT NOT NULL,
      league       TEXT NOT NULL,
      elo          REAL NOT NULL,
      games_played INTEGER NOT NULL,
      last_date    TEXT,
      -- Points scored / allowed per game, the EWMA the total model reads.
      pf           REAL,
      pa           REAL,
      -- The quarterback who started this team's most recent game. nflverse names
      -- the starter for played games but not for scheduled ones, so "who is
      -- playing on Sunday" is answered with "whoever played last Sunday".
      current_qb   TEXT,
      PRIMARY KEY (league, team_id)
    );

    -- One row per quarterback who has ever started. The adjustment is Elo points
    -- added to whatever team he starts for, so it compares across teams: +40 is a
    -- quarterback worth two points of margin more than a league-average starter.
    CREATE TABLE IF NOT EXISTS naf_qb_ratings (
      qb_id       TEXT NOT NULL,
      league      TEXT NOT NULL,
      name        TEXT,
      adjustment  REAL NOT NULL,
      starts      INTEGER NOT NULL,
      last_season INTEGER,
      last_date   TEXT,
      PRIMARY KEY (league, qb_id)
    );

    CREATE TABLE IF NOT EXISTS naf_upcoming (
      id            TEXT PRIMARY KEY,
      league        TEXT NOT NULL,
      season        INTEGER,
      week          INTEGER,
      commence_time TEXT,
      home_name     TEXT NOT NULL,
      away_name     TEXT NOT NULL,
      home_id       TEXT,
      away_id       TEXT,
      neutral       INTEGER DEFAULT 0,
      odds_home     REAL,
      odds_away     REAL,
      spread_line   REAL,
      total_line    REAL,
      books         INTEGER DEFAULT 0,
      source        TEXT,
      updated_at    TEXT
    );

    -- Write-once, like the other four: re-ingesting results must never erase
    -- the record of what the model actually said beforehand.
    CREATE TABLE IF NOT EXISTS naf_prediction_log (
      match_key       TEXT PRIMARY KEY,   -- league|season|week|away|home
      league          TEXT NOT NULL,
      upcoming_id     TEXT,
      commence_time   TEXT,
      home_id         TEXT NOT NULL,
      away_id         TEXT NOT NULL,
      home_name       TEXT,
      away_name       TEXT,
      prob_home       REAL NOT NULL,
      market_prob_home REAL,
      expected_margin REAL,
      expected_total  REAL,
      reliability     TEXT,
      predicted_at    TEXT NOT NULL,
      home_points     INTEGER,
      away_points     INTEGER,
      game_id         INTEGER,
      resolved_at     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_naf_predlog ON naf_prediction_log (league, resolved_at);

    -- ==================================================================
    -- THE BET LOG
    --
    -- Everything above this line is the app's own forecasts and how they
    -- scored. This table is the other half: what the PERSON actually staked.
    -- The two are deliberately separate — a model prediction is a claim about
    -- the world and exists whether or not anyone backs it, and conflating them
    -- would make "the model's accuracy" depend on which games someone felt like
    -- betting.
    --
    -- They are LINKED though, by model_prob and market_prob captured at the
    -- moment the bet was logged. That is what lets the tracker answer the one
    -- question a bettor actually has and no bookmaker's app can: when I agreed
    -- with the model, did I do better than when I did not?
    --
    -- WHAT IS NOT STORED: profit. It is derived from status, stake, odds and
    -- payout every time it is read (see profitOf in bets.ts). A stored profit is
    -- a second source of truth that goes stale the moment a status is corrected,
    -- and correcting a status is the single most common edit here.
    -- ==================================================================
    -- ===========================================================================
    -- EL BANCO DE PAPEL DEL MODELO
    -- ===========================================================================
    -- Distinto de la tabla "bets", que es el registro de las apuestas DE LA PERSONA.
    -- Esta es la del modelo apostando solo, con 1.000 de partida, para contestar a la
    -- única pregunta que de verdad importa de un modelo de apuestas: si se le hubiera
    -- hecho caso, ¿cuánto se habría ganado o perdido?
    --
    -- Dos reglas viven en la TABLA y no en el código, porque son las que hacen que el
    -- número signifique algo:
    --
    --   · "odds" se guarda tal cual estaba al apostar. Liquidar con el precio de hoy
    --     sería cobrar la apuesta al precio de después del partido.
    --   · "event_id" es UNIQUE. Sin eso, cada ciclo de refresco volvería a apostar al
    --     mismo partido y el banco se multiplicaría por las veces que alguien abrió
    --     la app. Es la clase de fallo que no se ve: los números salen bonitos.
    CREATE TABLE IF NOT EXISTS paper_bets (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      placed_at    TEXT NOT NULL,
      sport        TEXT NOT NULL,
      -- La identidad estable del partido en el log de predicciones.
      match_key    TEXT NOT NULL,
      -- Un partido, una apuesta. Ver arriba.
      event_id     TEXT NOT NULL UNIQUE,
      label        TEXT NOT NULL,
      selection    TEXT NOT NULL,
      -- Probabilidad del modelo para esta selección, al apostar.
      p_model      REAL NOT NULL,
      -- Probabilidad del mercado sin margen, al apostar.
      p_market     REAL NOT NULL,
      -- Cuota decimal ofrecida, al apostar.
      odds         REAL NOT NULL,
      stake        REAL NOT NULL,
      -- El banco ANTES de esta apuesta, para poder auditar el sizing después.
      bankroll_at  REAL NOT NULL,
      status       TEXT NOT NULL DEFAULT 'pending',
      settled_at   TEXT,
      profit       REAL
    );
    CREATE INDEX IF NOT EXISTS idx_paper_status ON paper_bets (status, placed_at);


    CREATE TABLE IF NOT EXISTS bets (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at  TEXT NOT NULL,
      -- The day the bet counts for, as a local YYYY-MM-DD. Separate from
      -- created_at because a bet placed at 01:00 on a game earlier that evening
      -- belongs to the evening, and because a bet can be logged after the fact.
      placed_on   TEXT NOT NULL,
      sport       TEXT NOT NULL,   -- football | basketball | baseball | nfl | tennis | other
      league      TEXT,
      event       TEXT NOT NULL,   -- "Seattle Seahawks vs New England Patriots"
      market      TEXT NOT NULL,   -- moneyline | spread | total | btts | other
      selection   TEXT NOT NULL,   -- "Seahawks -3.5"
      -- Decimal odds. One format only, converted at the edge if needed: storing
      -- "either decimal or American" is how a 2.50 becomes a +250.
      odds        REAL NOT NULL,
      stake       REAL NOT NULL,
      status      TEXT NOT NULL,   -- pending | won | lost | void | half_won | half_lost | cashout
      -- Only for cashout, where the returned amount is not a function of the odds.
      payout      REAL,
      settled_at  TEXT,
      notes       TEXT,
      -- The app's own numbers at the time of the bet, for the agreement report.
      model_prob  REAL,
      market_prob REAL,
      match_key   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bets_day ON bets (placed_on);
    CREATE INDEX IF NOT EXISTS idx_bets_status ON bets (status);

    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT
    );
`;


/**
 * Bring an existing database up to the current schema.
 *
 * `CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so a
 * database created by an earlier version keeps its old columns. Ingestion then
 * wipes the rows and fails on the first INSERT ("table matches has no column
 * named …"), leaving an empty database. Adding the missing columns here means an
 * upgrade never needs the user to delete their data by hand.
 */
const VERSIONED = {
  model_version: 'TEXT',
  model_config_version: 'TEXT',
  calibration_version: 'TEXT',
  data_version: 'TEXT',
  git_commit: 'TEXT',
};

/** Las columnas que una base anterior no tiene todavía (migración 1; `ALTER TABLE` resuelve el esquema solo). */
export function addMissingColumns(d: DatabaseSync): void {
  const columnsOf = (table: string): Set<string> => {
    try {
      const rows = d.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
      return new Set(rows.map((r) => r.name));
    } catch {
      return new Set();
    }
  };

  // table -> column -> definition
  const wanted: Record<string, Record<string, string>> = {
    // v32: intentos de entrega de lo aplazado por las horas de silencio (notifications/index.ts).
    notification_pending: {
      attempts: 'INTEGER NOT NULL DEFAULT 0',
      last_error: 'TEXT',
    },
    // Where a rating came from when the club has never played in this division.
    // Null for every rating earned normally; the id of the second division for a
    // club just promoted, whose Elo was transplanted with that country's measured
    // gap — see football/promotion.ts. It exists so the card can say so and so the
    // reliability band can use the transplant's MEASURED error (38 Elo in Spain)
    // instead of the "brand new team, knows nothing" default of 240.
    fb_team_ratings: {
      seeded_from: 'TEXT',
    },
    matches: {
      winner_rank: 'INTEGER',
      loser_rank: 'INTEGER',
      w_odds: 'REAL',
      l_odds: 'REAL',
    },
    // Starting quarterback and conditions. These columns were always in the
    // nflverse file we download; the parser simply ignored them until the model
    // learned to use the quarterback.
    naf_games: {
      home_qb_id: 'TEXT',
      away_qb_id: 'TEXT',
      home_qb_name: 'TEXT',
      away_qb_name: 'TEXT',
      roof: 'TEXT',
      temp: 'REAL',
      wind: 'REAL',
    },
    naf_upcoming: {
      home_qb_name: 'TEXT',
      away_qb_name: 'TEXT',
      roof: 'TEXT',
    },
    naf_team_ratings: {
      current_qb: 'TEXT',
    },
    // Conferencia y división (nflverse teams.csv), para la simulación de temporada.
    naf_teams: {
      conference: 'TEXT',
      division: 'TEXT',
    },
    fb_matches: {
      // Arrived with the openfootball source — see the note on the schema above.
      ht_home_goals: 'INTEGER',
      ht_away_goals: 'INTEGER',
      // Córners y tarjetas por partido. Las publica football-data.co.uk (columnas
      // HC/AC/HY/AY/HR/AR) y la ingesta las lee desde que existe el modelo de conteos.
      // Quedan NULL con las otras fuentes —openfootball y footballcsv solo traen
      // marcadores— y el modelo de córners y tarjetas se apaga solo cuando no hay nada
      // que ajustar, en vez de inventarse una media.
      home_corners: 'INTEGER',
      away_corners: 'INTEGER',
      home_yellows: 'INTEGER',
      away_yellows: 'INTEGER',
      home_reds: 'INTEGER',
      away_reds: 'INTEGER',
      // Fase 2C: de qué columna salieron odds_*, y Pinnacle temprano (PS) y de cierre (PSC)
      // por separado, para el CLV histórico (football/clv.ts). Nulos salvo con
      // football-data.co.uk, que es la única fuente que los publica.
      odds_source: 'TEXT',
      ps_home: 'REAL',
      ps_draw: 'REAL',
      ps_away: 'REAL',
      psc_home: 'REAL',
      psc_draw: 'REAL',
      psc_away: 'REAL',
    },
    fb_players: {
      yellow_cards: 'INTEGER NOT NULL DEFAULT 0',
      red_cards: 'INTEGER NOT NULL DEFAULT 0',
    },
    // LA PROBABILIDAD QUE SE ENSEÑÓ, al lado de la cruda. `prob_*` guarda lo que dijo
    // el modelo antes del post-proceso, y así debe seguir: el historial de la NFL existe
    // para medir el modelo contra el mercado, y para eso hace falta el modelo solo. Pero
    // «¿Acertó?» y «Hoy» leían esa misma columna, y en pantalla se enseña la FINAL —en la
    // NFL, un 90 % precio de mercado—. Resultado: el panel puntuaba una predicción que
    // nadie vio, y la peor de las dos.
    // El paper trading auditable: ver paper/schema.ts.
    paper_bets: { ...PAPER_BET_COLUMNS, policy_version_id: 'INTEGER' },
    // Fase 5: cadencia anulada desde Ajustes (la del código sigue en cadence_minutes) y
    // etiquetas del registro personal.
    scheduler_jobs: { cadence_override: 'REAL' },
    // Rediseño de noviembre: la moneda de cada apuesta. Las anteriores quedan NULL (sin indicar):
    // no se les supone ninguna.
    bets: { tags: 'TEXT', currency: 'TEXT', snapshot_id: 'INTEGER', commence_time: 'TEXT' },
    saved_predictions: { note: 'TEXT', note_updated_at: 'TEXT' },
    // La versión de la política bajo la que se evaluó cada señal (Fase 3.5).
    edge_signals: { policy_version_id: 'INTEGER' },
    // Seguimiento: los grupos de correlación de cada apuesta de estrategia, congelados al apostar.
    strategy_bets: { correlation_groups: 'TEXT' },
    // Qué versión exacta produjo cada predicción (fase 5): ver versions.ts.
    prediction_log: VERSIONED,
    fb_prediction_log: { ...VERSIONED, shown_home: 'REAL', shown_draw: 'REAL', shown_away: 'REAL' },
    bb_prediction_log: VERSIONED,
    bsb_prediction_log: VERSIONED,
    naf_prediction_log: { ...VERSIONED, shown_home: 'REAL' },
  };

  for (const [table, cols] of Object.entries(wanted)) {
    const existing = columnsOf(table);
    if (existing.size === 0) continue; // table not created yet — schema handles it
    for (const [col, def] of Object.entries(cols)) {
      if (!existing.has(col)) {
        d.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
      }
    }
  }
}

/** Dónde vive una clave: estado del libro mayor en `settings`, procedencia de datos en `meta`. */
function tablaDeClave(key: string): string {
  return claveEsLedger(key) ? `${LEDGER_SCHEMA}.settings` : 'meta';
}

export function setMeta(key: string, value: string): void {
  const d = getDb();
  if (claveEsLedger(key)) {
    d.prepare(`INSERT INTO ${tablaDeClave(key)} (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(key, value, new Date().toISOString());
    return;
  }
  d.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?').run(key, value, value);
}

export function getMeta(key: string): string | null {
  const row = getDb().prepare(`SELECT value FROM ${tablaDeClave(key)} WHERE key = ?`).get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

/**
 * Wipe all ingested data (used before a fresh seed or full re-ingest).
 *
 * `prediction_log` and `player_ids` are intentionally absent from this list.
 * The first holds the app's own track record (what it predicted, before the
 * match), which is earned over time and must survive a history re-ingest. The
 * second keeps a name's numeric id stable across runs, which is what makes those
 * logged predictions still refer to the same players afterwards. Everything else
 * is re-derivable from the sources.
 */
/**
 * The `meta` keys that belong to TENNIS, and therefore the only ones resetData may
 * touch.
 *
 * Listed explicitly because `meta` is the one table shared by all five sports, and
 * this function used to end with `DELETE FROM meta` — so `npm run update-data`, which
 * is the TENNIS command, silently erased every other sport's provenance:
 *
 *   · fb_data_source / fb_updated_at / fb_squads_*  → the football tab went back to
 *     showing "origen sin registrar" and no refresh time,
 *   · bb_ / bsb_ / naf: the same for the other three,
 *   · and `bb_margin_sigma_nba`, so basketball dropped from its measured σ (14.14)
 *     back to the frozen fallback of 11.7 — the one that covers 61 % of games where
 *     a normal says 68 %. A model got quietly worse because a different sport was
 *     updated.
 *
 * Nothing failed and nothing was logged. Every sport keeps its own tables precisely
 * so that updating one cannot disturb another; this was the single place that broke
 * that promise.
 *
 * Tennis keys are the UNPREFIXED ones, for historical reasons — tennis came first and
 * the other four adopted a prefix afterwards. A new tennis key must be added here, or
 * it will survive a reset and go stale.
 */
const TENNIS_META_KEYS = [
  'data_source',
  'updated_at',
  'odds_source',
  'odds_fallback_reason',
  'odds_fallback_detail',
  'odds_refreshed_at',
  'seeded_at',
  'history_through',
];

export function resetData(): void {
  const d = getDb();
  for (const t of ['upcoming_matches', 'player_ratings', 'player_rankings', 'matches', 'players']) {
    d.exec(`DELETE FROM ${t};`);
  }
  // Las anomalías de TML describen filas de `matches`: se van con ellas (la próxima ingesta las vuelve a apuntar).
  d.exec("DELETE FROM ingest_anomalias WHERE fuente LIKE 'tml:%'");
  const del = d.prepare('DELETE FROM meta WHERE key = ?');
  for (const k of TENNIS_META_KEYS) del.run(k);
}
