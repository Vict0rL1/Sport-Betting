// Rutas de analítica (Fase 4): fiabilidad, segmentos, monitorización y simulaciones.
// Nada de aquí cambia una probabilidad publicada: se lee, se enseña y se guarda para graficar.

import type { FastifyInstance } from 'fastify';
import { fiabilidad } from '../evaluation/reliability.ts';
import { calibracion, partidosDelPeriodo, rendimiento, type Filtros } from '../evaluation/calibracion.ts';
import { segmentos } from '../evaluation/segmentos.ts';
import { monitorizacion } from '../monitoring/series.ts';
import { simulacionDelDia } from '../simulation/season.ts';
import { torneoTenis } from '../simulation/torneo.ts';
import { combinada, validarPatas } from '../picks/parlay.ts';
import { cacheado } from '../cache/respuestas.ts';
import { inteligenciaMercado } from '../odds/intel.ts';
import { historiaElo } from '../elo/historia.ts';
import { tarjetaSvg } from '../picks/tarjeta.ts';
import { buscar } from '../buscar/index.ts';
import { getDb } from '../db.ts';
import { ORDEN_LIBRE, POLITICA_EVALUACION, finalDeFila, indiceFavorito, joinFinal, resolverEvaluada } from '../evaluation/evaluada.ts';
import { clasePrepartido } from '../prematch/tiempo.ts';
import { FUENTES, probSql, empateSql, visitanteSql } from '../today.ts';
import { isSportId, SPORT_IDS, type SportId } from '../sports.ts';
import { featureEncendida } from '../features.ts';
import { ESQUEMA_ERROR, ESQUEMA_FIABILIDAD, ESQUEMA_SEGMENTOS, ESQUEMA_MONITORIZACION, ESQUEMA_SIMULACION, ESQUEMA_TORNEO, ESQUEMA_COMBINADA, ESQUEMA_INTEL, ESQUEMA_HISTORIA_ELO, ESQUEMA_HISTORIAL_SIMULACION, ESQUEMA_RESULTADO, ESQUEMA_BUSQUEDA, ESQUEMA_CUOTAS_POR_CASA } from '../api/schemas.ts';

const DEPORTE = { type: 'object', properties: { sport: { type: 'string', enum: [...SPORT_IDS] } }, required: ['sport'] } as const;

/** Los filtros de la fase E: cohorte, versión, días locales (desde/hasta) y liga. */
const FILTROS = {
  type: 'object',
  properties: {
    sport: { type: 'string', enum: [...SPORT_IDS] },
    cohorte: { type: 'string', enum: ['final', 'legado'] },
    version: { type: 'string', maxLength: 80 },
    desde: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    hasta: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    liga: { type: 'string', maxLength: 40 },
    periodo: { type: 'string', enum: ['mes', 'semana'] },
    clave: { type: 'string', maxLength: 10 },
  },
  required: ['sport'],
} as const;
/** Las respuestas de la fase E se describen en evaluation/calibracion.ts; aquí no se recorta nada. */
const ABIERTO = { type: 'object', additionalProperties: true } as const;
type ConsultaE = { sport: string; cohorte?: 'final' | 'legado'; version?: string; desde?: string; hasta?: string; liga?: string; periodo?: 'mes' | 'semana'; clave?: string };
const filtrosDe = (q: ConsultaE): Filtros => ({ cohorte: q.cohorte, version: q.version, desde: q.desde, hasta: q.hasta, liga: q.liga });

export async function registerAnaliticaRoutes(app: FastifyInstance): Promise<void> {
  // Fase E (seguimiento del PR #18): calibración por partido y rendimiento por periodo. Las de siempre
  // (/api/evaluation/reliability y /api/monitoring) no cambian: de ellas cuelgan el PSI y la deriva.
  app.get<{ Querystring: ConsultaE }>(
    '/api/evaluation/calibracion',
    { schema: { tags: ['analítica'], summary: 'Calibración por partido (calibracion-partido-v1): un partido por panel, Wilson, sin veredicto por cubeta', querystring: FILTROS, response: { 200: ABIERTO, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('analitica.calibracion')) return reply.code(404).send({ error: 'apagado (features.json: analitica.calibracion)' });
      if (!isSportId(req.query.sport)) return reply.code(404).send({ error: 'deporte desconocido' });
      return calibracion(req.query.sport, filtrosDe(req.query));
    },
  );
  app.get<{ Querystring: ConsultaE }>(
    '/api/evaluation/rendimiento',
    { schema: { tags: ['analítica'], summary: 'Brier por mes o semana (rendimiento-periodo-v1), por cohorte y versión, con n y exclusiones', querystring: FILTROS, response: { 200: ABIERTO, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('analitica.rendimiento')) return reply.code(404).send({ error: 'apagado (features.json: analitica.rendimiento)' });
      if (!isSportId(req.query.sport)) return reply.code(404).send({ error: 'deporte desconocido' });
      return rendimiento(req.query.sport, filtrosDe(req.query), req.query.periodo ?? 'mes');
    },
  );
  app.get<{ Querystring: ConsultaE }>(
    '/api/evaluation/rendimiento/partidos',
    { schema: { tags: ['analítica'], summary: 'Los partidos de un periodo del rendimiento (las mismas filas que el punto)', querystring: FILTROS, response: { 200: ABIERTO, 400: ESQUEMA_ERROR, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('analitica.rendimiento')) return reply.code(404).send({ error: 'apagado (features.json: analitica.rendimiento)' });
      if (!isSportId(req.query.sport)) return reply.code(404).send({ error: 'deporte desconocido' });
      if (!req.query.clave) return reply.code(400).send({ error: 'falta el periodo (clave)' });
      // Un punto es una cohorte y una versión: sin las dos, el desglose mezclaría varios puntos.
      if (!req.query.cohorte || req.query.version == null) return reply.code(400).send({ error: 'faltan la cohorte y la versión del punto' });
      return partidosDelPeriodo(req.query.sport, filtrosDe(req.query), req.query.periodo ?? 'mes', req.query.clave);
    },
  );

  app.get<{ Querystring: { sport: string } }>(
    '/api/evaluation/reliability',
    { schema: { tags: ['analítica'], summary: 'Diagrama de fiabilidad (backtest y vivo, sin mezclar)', querystring: DEPORTE, response: { 200: ESQUEMA_FIABILIDAD, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('analitica.fiabilidad')) return reply.code(404).send({ error: 'apagado (features.json: analitica.fiabilidad)' });
      if (!isSportId(req.query.sport)) return reply.code(404).send({ error: 'deporte desconocido' });
      return fiabilidad(req.query.sport);
    },
  );
  app.get<{ Querystring: { sport: string } }>(
    '/api/evaluation/segmentos',
    { schema: { tags: ['analítica'], summary: 'Acierto, Brier y CLV por segmento (solo celdas con muestra)', querystring: DEPORTE, response: { 200: ESQUEMA_SEGMENTOS, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('analitica.segmentos')) return reply.code(404).send({ error: 'apagado (features.json: analitica.segmentos)' });
      if (!isSportId(req.query.sport)) return reply.code(404).send({ error: 'deporte desconocido' });
      return segmentos(req.query.sport);
    },
  );
  app.get<{ Querystring: { sport: string } }>(
    '/api/monitoring',
    { schema: { tags: ['analítica'], summary: 'Ventana móvil de 4 semanas, PSI contra el backtest y deriva', querystring: DEPORTE, response: { 200: ESQUEMA_MONITORIZACION, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('analitica.monitorizacion')) return reply.code(404).send({ error: 'apagado (features.json: analitica.monitorizacion)' });
      if (!isSportId(req.query.sport)) return reply.code(404).send({ error: 'deporte desconocido' });
      return monitorizacion(req.query.sport);
    },
  );
  app.get<{ Params: { sport: string; league: string } }>(
    '/api/simulation/season/:sport/:league',
    { schema: { tags: ['analítica'], summary: 'Simulación Monte Carlo de la temporada (cacheada por día; no es predicción publicada)', params: { type: 'object', properties: { sport: { type: 'string' }, league: { type: 'string' } }, required: ['sport', 'league'] }, response: { 200: ESQUEMA_SIMULACION, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('simulacion.temporada')) return reply.code(404).send({ error: 'apagado (features.json: simulacion.temporada)' });
      const s = req.params.sport;
      if (!isSportId(s) || s === 'tennis') return reply.code(404).send({ error: 'deporte sin temporada de liga' });
      // La NHL no tiene simulación: ver DeporteSimulable en simulation/season.ts.
      if (s === 'nhl') return reply.code(404).send({ error: 'la NHL no tiene simulación de temporada (sin calendario completo ni derrotas en la prórroga en el archivo)' });
      if (s === 'ufc') return reply.code(404).send({ error: 'la UFC no tiene temporada ni clasificación de liga que simular' });
      if (!/^[a-z0-9_-]{1,32}$/.test(req.params.league)) return reply.code(404).send({ error: 'liga desconocida' });
      return simulacionDelDia(s, req.params.league);
    },
  );
  app.get('/api/simulation/torneo', { schema: { tags: ['analítica'], summary: 'Cuadro de tenis: no hay fuente, y lo dice', response: { 200: ESQUEMA_TORNEO, 404: ESQUEMA_ERROR } } }, async (_req, reply) => {
    if (!featureEncendida('simulacion.torneo')) return reply.code(404).send({ error: 'apagado (features.json: simulacion.torneo)' });
    return torneoTenis();
  });
  app.post<{ Body: { patas?: unknown } }>(
    '/api/picks/parlay',
    { schema: { tags: ['analítica'], summary: 'Probabilidad conjunta de una selección descontando la correlación medida (aproximación)', body: { type: 'object', properties: { patas: { type: 'array', items: { type: 'object', additionalProperties: true } } }, required: ['patas'] }, response: { 200: ESQUEMA_COMBINADA, 400: ESQUEMA_ERROR, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('picks.combinadasCorrelacion')) return reply.code(404).send({ error: 'apagado (features.json: picks.combinadasCorrelacion)' });
      try {
        return combinada(validarPatas(req.body.patas));
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }
    },
  );
  app.get('/api/odds/intel', { schema: { tags: ['analítica'], summary: 'Steam moves, surebets y referencia afilada (aproximación)', response: { 200: ESQUEMA_INTEL, 404: ESQUEMA_ERROR } } }, async (_req, reply) => {
    if (!featureEncendida('mercado.inteligencia')) return reply.code(404).send({ error: 'apagado (features.json: mercado.inteligencia)' });
    // Los mismos precios dan lo mismo: se guarda un minuto o hasta la siguiente descarga de cuotas.
    const { u } = getDb().prepare('SELECT MAX(id) AS u FROM odds_snapshots').get() as { u: number | null };
    return cacheado('intel', String(u), () => inteligenciaMercado(), Date.now(), 60_000);
  });

  // ---- Fase 5: lo que piden las páginas nuevas ----
  app.get<{ Params: { sport: string; league: string; id: string } }>(
    '/api/elo/historia/:sport/:league/:id',
    { schema: { tags: ['analítica'], summary: 'Elo de un equipo antes de cada partido (reproducción de la liga, cacheada por día)', response: { 200: ESQUEMA_HISTORIA_ELO, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      const s = req.params.sport;
      if (!isSportId(s) || s === 'tennis') return reply.code(404).send({ error: 'deporte sin equipos' });
      if (!/^[a-z0-9_-]{1,32}$/.test(req.params.league)) return reply.code(404).send({ error: 'liga desconocida' });
      return historiaElo(s, req.params.league, req.params.id);
    },
  );
  app.get<{ Params: { sport: string; league: string } }>(
    '/api/simulation/season/:sport/:league/historial',
    { schema: { tags: ['analítica'], summary: 'Cómo se movieron las probabilidades de la simulación de temporada, día a día', response: { 200: ESQUEMA_HISTORIAL_SIMULACION, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      const s = req.params.sport;
      if (!isSportId(s) || s === 'tennis') return reply.code(404).send({ error: 'deporte sin temporada de liga' });
      const filas = getDb().prepare('SELECT day, result FROM simulation_runs WHERE sport = ? AND league = ? ORDER BY day').all(s, req.params.league) as { day: string; result: string }[];
      const dias = filas.map((f) => {
        const r = JSON.parse(f.result) as { equipos: { id: string; nombre: string; titulo: number; top: number; descenso: number; puntosEsperados: number }[] };
        return { dia: f.day, equipos: r.equipos.map((e) => ({ id: e.id, nombre: e.nombre, titulo: e.titulo, top: e.top, descenso: e.descenso, puntosEsperados: e.puntosEsperados })) };
      });
      return { sport: s, league: req.params.league, dias };
    },
  );
  app.get<{ Params: { sport: string; key: string } }>(
    '/api/resultado/:sport/:key',
    { schema: { tags: ['analítica'], summary: '¿Acertó? El resultado de un partido con predicción. `probabilidades` son las EVALUADAS (política `final-congelada-v1`, ver `evaluacion`); la publicación original va en `publicada`', response: { 200: ESQUEMA_RESULTADO, 404: ESQUEMA_ERROR } } },
    async (req, reply) => {
      const s = req.params.sport;
      if (!isSportId(s)) return reply.code(404).send({ error: 'deporte desconocido' });
      const DEPORTE: Record<SportId, string> = { football: 'Fútbol', basketball: 'Baloncesto', baseball: 'Béisbol', nfl: 'NFL', nhl: 'NHL', ufc: 'UFC', tennis: 'Tenis' };
      const f = FUENTES.find((x) => x.deporte === DEPORTE[s]);
      if (!f) return reply.code(404).send({ error: 'deporte desconocido' });
      const marcador: Record<SportId, [string, string] | null> = { football: ['home_goals', 'away_goals'], basketball: ['home_pts', 'away_pts'], baseball: ['home_runs', 'away_runs'], nfl: ['home_points', 'away_points'], nhl: ['home_goals', 'away_goals'], ufc: ['home_score', 'away_score'], tennis: null };
      const m = marcador[s];
      // La UFC: el «marcador» 1-0 solo dice quién ganó; lo que se enseña es el método (o empate / sin resultado).
      const extra = (m ? `, l.${m[0]} AS g1, l.${m[1]} AS g2` : ', l.winner_id AS ganador, l.p1_id AS p1') + (s === 'ufc' ? ', l.outcome AS oc, l.metodo AS met' : '');
      let fila: Record<string, unknown> | undefined;
      const pf = joinFinal(s, 'l.', f.clave);
      try {
        fila = getDb().prepare(`SELECT l.${f.casa} AS casa, l.${f.fuera} AS fuera, ${probSql(f, 'l.')} AS p ${f.empate ? `, ${empateSql(f, 'l.')} AS pe, ${visitanteSql(f, 'l.')} AS pa` : ''}, l.${f.resuelto} AS resuelto, l.commence_time AS cuando, l.predicted_at AS publicadaEn, l.model_version AS version ${extra}, ${pf.columnas} FROM ${f.log} l ${pf.join} WHERE l.${f.clave} = ? ORDER BY l.rowid DESC LIMIT 1`).get(req.params.key) as Record<string, unknown> | undefined;
      } catch {
        fila = undefined;
      }
      if (!fila) return reply.code(404).send({ error: 'sin predicción registrada para este partido' });
      const resuelto = fila.resuelto != null;
      let resultado: 'casa' | 'empate' | 'fuera' | null = null;
      let marcadorTxt: string | null = null;
      if (resuelto) {
        if (m) {
          const g1 = Number(fila.g1);
          const g2 = Number(fila.g2);
          resultado = g1 > g2 ? 'casa' : g1 === g2 ? 'empate' : 'fuera';
          marcadorTxt = s === 'ufc' ? (fila.oc === 'EMPATE' ? 'empate' : fila.oc === 'NC' ? 'sin resultado' : ((fila.met as string | null) ?? null)) : `${g1}–${g2}`;
        } else resultado = fila.ganador === fila.p1 ? 'casa' : 'fuera';
      }
      // La publicación original (lo que dijo el registro) y la EVALUADA (evaluation/evaluada.ts): la
      // final congelada antes del inicio o, sin final, la publicación marcada «legado». Una fila
      // escrita en o después del inicio no es pre-partido y no se puntúa.
      const p = Number(fila.p);
      const pe = fila.pe == null ? null : Number(fila.pe);
      const n = f.empate ? 3 : 2;
      // El visitante del fútbol, el guardado (no 1 − local − empate): una publicación que no suma 1 se
      // excluye aquí igual que en vivo y en «¿Acertó?» (revisión quant de los diferidos, 25-nov).
      const publicadas = Number.isFinite(p) ? (f.empate ? [p, pe ?? NaN, fila.pa == null ? NaN : Number(fila.pa)] : [p, 1 - p]) : null;
      const prepartido = clasePrepartido(fila.publicadaEn as string | null, fila.cuando as string | null) === 'prepartido';
      // El partido entra solo si su publicación es anterior al inicio, como en Rendimiento y en la
      // evaluación en vivo: una publicación tardía queda fuera aunque haya una final (hallazgo 6).
      const ev = !prepartido
        ? ({ ok: false, motivo: publicadas ? 'publicacion-tardia' : 'sin-publicacion' } as const)
        : resolverEvaluada(publicadas ? { probs: publicadas, mercado: null, version: (fila.version as string | null) ?? null, en: String(fila.publicadaEn) } : null, finalDeFila(fila), n, {
            nombres: [String(fila.casa), String(fila.fuera)],
            ordenLibre: ORDEN_LIBRE.has(s),
          });
      const probs = ev.ok ? ev.evaluada.probs : (publicadas ?? []);
      const favorito = ev.ok ? indiceFavorito(probs) : null;
      // Con dos resultados, un empate (la NFL; la UFC con empate o sin resultado) no es acierto ni fallo:
      // la apuesta se devuelve. Antes caía en el índice 1, que con dos salidas es el visitante.
      const indice = resultado == null ? null : resultado === 'casa' ? 0 : resultado === 'empate' ? (n === 3 ? 1 : null) : n - 1;
      const evaluacion = ev.ok
        ? { politica: ev.evaluada.politica, tipo: ev.evaluada.tipo, fuente: ev.evaluada.fuente, capturadaEn: ev.evaluada.capturadaEn, snapshotId: ev.evaluada.snapshotId, version: ev.evaluada.version, motivo: null }
        : { politica: POLITICA_EVALUACION, tipo: null, fuente: null, capturadaEn: null, snapshotId: null, version: null, motivo: ev.motivo };
      return {
        sport: s,
        matchKey: req.params.key,
        casa: String(fila.casa),
        fuera: String(fila.fuera),
        cuando: (fila.cuando as string | null) ?? null,
        probabilidades: probs,
        resuelto,
        resultado,
        marcador: marcadorTxt,
        probabilidadDada: indice == null || !ev.ok ? null : probs[indice],
        acerto: indice == null || favorito == null ? null : indice === favorito,
        evaluacion,
        publicada: publicadas ? { probabilidades: publicadas, en: String(fila.publicadaEn) } : null,
      };
    },
  );
  app.get<{ Params: { id: string }; Querystring: { market?: string } }>(
    '/api/odds/casas/:id',
    { schema: { tags: ['analítica'], summary: 'Movimiento de cuotas por casa de un evento (las 8 casas con más observaciones)', response: { 200: ESQUEMA_CUOTAS_POR_CASA } } },
    async (req) => {
      const id = req.params.id.replace(/^odds-/, '');
      const market = req.query.market ?? 'h2h';
      const filas = getDb()
        .prepare('SELECT bookmaker, selection, odds_decimal AS odds, observed_at AS at FROM odds_snapshots WHERE event_id = ? AND market = ? AND withdrawn = 0 AND odds_decimal IS NOT NULL ORDER BY observed_at')
        .all(id, market) as { bookmaker: string; selection: string; odds: number; at: string }[];
      const cuenta = new Map<string, number>();
      for (const f of filas) cuenta.set(f.bookmaker, (cuenta.get(f.bookmaker) ?? 0) + 1);
      const casas = [...cuenta.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c]) => c);
      const series = casas.flatMap((casa) => [...new Set(filas.filter((f) => f.bookmaker === casa).map((f) => f.selection))].map((sel) => ({ casa, seleccion: sel, puntos: filas.filter((f) => f.bookmaker === casa && f.selection === sel).map((f) => ({ at: f.at, cuota: f.odds })) })));
      return { eventId: id, market, casas, series };
    },
  );
  app.get<{ Querystring: { q?: string } }>('/api/buscar', { schema: { tags: ['interfaz'], summary: 'Búsqueda global: equipos, jugadores, partidos y ligas', querystring: { type: 'object', properties: { q: { type: 'string' } } }, response: { 200: ESQUEMA_BUSQUEDA, 404: ESQUEMA_ERROR } } }, async (req, reply) => {
    if (!featureEncendida('interfaz.busqueda')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.busqueda)' });
    return { q: req.query.q ?? '', resultados: buscar((req.query.q ?? '').slice(0, 80)) };
  });
  app.post<{ Body: { patas?: unknown } }>('/api/picks/tarjeta.svg', { schema: { tags: ['analítica'], summary: 'La tarjeta de «Mi selección» como SVG (el navegador la guarda como PNG)', body: { type: 'object', properties: { patas: { type: 'array', items: { type: 'object', additionalProperties: true } } }, required: ['patas'] }, response: { 200: { type: 'string' }, 400: ESQUEMA_ERROR } } }, async (req, reply) => {
    try {
      const patas = validarPatas(req.body.patas);
      return reply.type('image/svg+xml; charset=utf-8').send(tarjetaSvg(patas, combinada(patas)));
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });
}
