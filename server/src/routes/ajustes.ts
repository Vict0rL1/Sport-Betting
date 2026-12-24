// Rutas de la interfaz (Fase 5): estado global (la píldora), errores (Diagnóstico),
// interruptores desde Ajustes, ajustes de la persona y seguimiento.

import type { FastifyInstance } from 'fastify';
import { env } from '../config.ts';
import { getDb, setMeta } from '../db.ts';
import { getQuota, planTotal } from '../oddsQuota.ts';
import { versionsFor } from '../versions.ts';
import { fechaDeDatos } from '../prematch/snapshots.ts';
import { ejecuciones } from '../ingest/runs.ts';
import { ultimaCopia } from '../db/backup.ts';
import { contarErrores, leerErrores } from '../security/errors.ts';
import { estado as estadoTrabajos } from '../scheduler/registry.ts';
import { leerFeatures, fijarAnulacion, estadoFeatures, CLAVE_ANULACIONES, featureEncendida, soloArranque } from '../features.ts';
import { leerAjustes, guardarAjustes, idiomaDeAcceptLanguage, AjustesIlegibles } from '../ajustes/index.ts';
import { listarSeguidos, seguir, dejarDeSeguir, validarSeguido } from '../watchlist/index.ts';
import { anotarGuardada, guardarInstantanea, listarGuardadas, NOTA_MAX, quitarGuardada } from '../watchlist/guardadas.ts';
import { SPORT_IDS, type SportId } from '../sports.ts';
import { cuotasPorDeporte, programadorCuotas } from '../odds/deportesCuotas.ts';
import { politica } from '../staking/policyStore.ts';
import { ESQUEMA_ERROR, ESQUEMA_ESTADO, ESQUEMA_CUOTAS_AL_DIA, ESQUEMA_ERRORES, ESQUEMA_FEATURE, ESQUEMA_AJUSTES, ESQUEMA_WATCHLIST, ESQUEMA_SEGUIDO } from '../api/schemas.ts';

const TABLA_PROXIMOS: Record<SportId, string> = { tennis: 'upcoming_matches', football: 'fb_upcoming', basketball: 'bb_upcoming', baseball: 'bsb_upcoming', nfl: 'naf_upcoming', nhl: 'nhl_upcoming', ufc: 'ufc_upcoming' };

function cuotasDeportes(ahora: Date) {
  let horas = 6;
  try {
    horas = politica().abstencion.precioViejoHoras;
  } catch {
    // la de la política por defecto
  }
  try {
    return cuotasPorDeporte(ahora, horas);
  } catch {
    return [];
  }
}

/** El estado que resume la píldora: una sola petición, nada que se repita por pestaña. */
export function estadoGlobal(ahora = new Date()) {
  const db = getDb();
  const q = getQuota();
  const deportes = SPORT_IDS.map((sport) => {
    let datosHasta: string | null = null;
    try {
      datosHasta = fechaDeDatos(versionsFor(sport).data_version);
    } catch {
      datosHasta = null;
    }
    let proximos = 0;
    let ultimaCuota: string | null = null;
    try {
      const t = TABLA_PROXIMOS[sport];
      proximos = (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE source <> 'fixture'`).get() as { n: number }).n;
      ultimaCuota = ((db.prepare(`SELECT MAX(updated_at) AS u FROM ${t} WHERE source <> 'fixture'`).get() as { u: string | null }).u) ?? null;
    } catch {
      proximos = 0;
    }
    return { sport, datosHasta, proximos, ultimaCuota };
  });
  const resultados = ejecuciones({ source: 'results:ciclo', limite: 1 })[0] ?? null;
  const desde24h = new Date(ahora.getTime() - 24 * 3_600_000).toISOString();
  let errores24h = 0;
  try {
    errores24h = contarErrores(desde24h);
  } catch {
    errores24h = 0;
  }
  let trabajosConError = 0;
  try {
    trabajosConError = estadoTrabajos().filter((t) => t.lastStatus === 'error').length;
  } catch {
    trabajosConError = 0;
  }
  return {
    generado: ahora.toISOString(),
    cuotas: { modo: env.oddsApiKey ? ('real' as const) : ('demo' as const), clave: !!env.oddsApiKey, restantes: q.remaining, plan: planTotal(), ultimaConsulta: q.checkedAt, error: q.lastError },
    // El estado de las cuotas de cada deporte (investigación del 6-dic): actualizando, al día, viejas,
    // sin mercado, frenadas o con error, con la hora de las últimas reales. Solo LEE: mirar el estado
    // nunca dispara una petición (eso es POST /api/cuotas/al-dia, al cargar o volver a la app).
    cuotasDeportes: cuotasDeportes(ahora),
    deportes,
    resultados: { ultima: resultados?.finished_at ?? resultados?.started_at ?? null, estado: resultados?.status ?? null },
    copia: { ultima: ultimaCopia()?.cuando ?? null },
    errores24h,
    trabajosConError,
  };
}

export async function registerAjustesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/estado', { schema: { tags: ['interfaz'], summary: 'Estado global para la píldora: cuotas, frescura por deporte, resultados, copia y errores', response: { 200: ESQUEMA_ESTADO } } }, async () => estadoGlobal());
  // ALGUIEN ESTÁ USANDO LA APP (la web lo llama al cargar y al volver a la pestaña, nunca en bucle):
  // los deportes con cuotas de más de CUOTAS_AL_USAR_MINUTOS se piden en segundo plano, una vez para
  // todas las pestañas. Contesta enseguida con qué se pidió y el estado de cada deporte.
  app.post('/api/cuotas/al-dia', { schema: { tags: ['interfaz'], summary: 'Al abrir o volver a la app: renueva en segundo plano las cuotas viejas (una vez para todas las pestañas)', response: { 200: ESQUEMA_CUOTAS_AL_DIA } } }, async () => {
    let iniciados: string[] = [];
    try {
      iniciados = programadorCuotas().alDia();
    } catch {
      iniciados = [];
    }
    return { iniciados, deportes: cuotasDeportes(new Date()) };
  });

  app.get<{ Querystring: { limite?: string } }>('/api/errores', { schema: { tags: ['interfaz'], summary: 'Últimos errores del servidor (error_log), sin pila ni agente', querystring: { type: 'object', properties: { limite: { type: 'string' } } }, response: { 200: ESQUEMA_ERRORES, 404: ESQUEMA_ERROR } } }, async (req, reply) => {
    if (!featureEncendida('interfaz.diagnostico')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.diagnostico)' });
    const errores = leerErrores(Math.min(200, Number(req.query.limite) || 50)).map(({ stack: _s, ...e }) => e);
    return { errores, total24h: contarErrores(new Date(Date.now() - 24 * 3_600_000).toISOString()) };
  });

  app.patch<{ Params: { nombre: string }; Body: { on?: boolean | null } }>(
    '/api/features/:nombre',
    { schema: { tags: ['interfaz'], summary: 'Anular un interruptor desde Ajustes (on: true/false; null quita la anulación). En los de arranque (auth.*, seguridad.*, politica.versionada), true/false se rechazan con 403 y null solo quita una anulación guardada de antes', body: { type: 'object', properties: { on: { type: ['boolean', 'null'] } }, required: ['on'] }, response: { 200: ESQUEMA_FEATURE, 403: ESQUEMA_ERROR, 404: ESQUEMA_ERROR, 409: ESQUEMA_ERROR } } },
    async (req, reply) => {
      if (!featureEncendida('interfaz.ajustes')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.ajustes)' });
      // Object.hasOwn: con `in`, «constructor» o «__proto__» pasaban por interruptores y se guardaban.
      if (!Object.hasOwn(leerFeatures(), req.params.nombre)) return reply.code(404).send({ error: 'interruptor desconocido' });
      if (soloArranque(req.params.nombre) && req.body.on != null) return reply.code(403).send({ error: `${req.params.nombre} solo se cambia al arrancar (config/features.json): la puerta, las cabeceras de seguridad y la política versionada no se cambian desde la API` });
      try {
        fijarAnulacion(req.params.nombre, req.body.on ?? null, (json) => setMeta(CLAVE_ANULACIONES, json));
      } catch (e) {
        // Lo guardado no se puede leer: no se reescribe (se perderían las demás anulaciones).
        if (/no se puede leer/.test((e as Error).message)) return reply.code(409).send({ error: (e as Error).message });
        throw e;
      }
      return estadoFeatures()[req.params.nombre];
    },
  );

  app.get('/api/ajustes', { schema: { tags: ['interfaz'], summary: 'Ajustes de la persona (tema, idioma, deportes visibles, banco personal)', response: { 200: ESQUEMA_AJUSTES } } }, async (req) => ({
    ajustes: leerAjustes(),
    idiomaNavegador: idiomaDeAcceptLanguage(req.headers['accept-language']),
  }));
  app.put<{ Body: Record<string, unknown> }>('/api/ajustes', { schema: { tags: ['interfaz'], summary: 'Cambiar ajustes (solo claves conocidas y válidas)', body: { type: 'object', additionalProperties: true }, response: { 200: ESQUEMA_AJUSTES, 400: ESQUEMA_ERROR, 404: ESQUEMA_ERROR, 409: ESQUEMA_ERROR } } }, async (req, reply) => {
    if (!featureEncendida('interfaz.ajustes')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.ajustes)' });
    try {
      return { ajustes: guardarAjustes(req.body ?? {}), idiomaNavegador: idiomaDeAcceptLanguage(req.headers['accept-language']) };
    } catch (e) {
      return reply.code(e instanceof AjustesIlegibles ? 409 : 400).send({ error: (e as Error).message });
    }
  });

  app.get('/api/watchlist', { schema: { tags: ['interfaz'], summary: 'Equipos, jugadores y partidos seguidos', response: { 200: ESQUEMA_WATCHLIST } } }, async () => ({ seguidos: listarSeguidos() }));
  app.post<{ Body: unknown }>('/api/watchlist', { schema: { tags: ['interfaz'], summary: 'Seguir un equipo, jugador o partido', body: { type: 'object', additionalProperties: true }, response: { 200: ESQUEMA_SEGUIDO, 400: ESQUEMA_ERROR, 404: ESQUEMA_ERROR } } }, async (req, reply) => {
    if (!featureEncendida('interfaz.seguimiento')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.seguimiento)' });
    try {
      return seguir(validarSeguido(req.body));
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });
  app.delete<{ Params: { id: string } }>('/api/watchlist/:id', { schema: { tags: ['interfaz'], summary: 'Dejar de seguir', response: { 200: { type: 'object', properties: { borrado: { type: 'boolean' } }, required: ['borrado'] }, 404: ESQUEMA_ERROR } } }, async (req, reply) => {
    const ok = dejarDeSeguir(Number(req.params.id));
    if (!ok) return reply.code(404).send({ error: 'no se seguía' });
    return { borrado: true };
  });

  // Estimaciones guardadas (rediseño de noviembre, FAV-3): referencias a instantáneas que ya existen.
  app.get('/api/guardadas', { schema: { tags: ['interfaz'], summary: 'Estimaciones guardadas (referencias a instantáneas pre-partido)' } }, async () => ({ guardadas: listarGuardadas() }));
  app.post<{ Body: { sport?: string; matchKey?: string; snapshotId?: number } }>('/api/guardadas', { schema: { tags: ['interfaz'], summary: 'Guardar una instantánea concreta', body: { type: 'object', properties: { sport: { type: 'string' }, matchKey: { type: 'string' }, snapshotId: { type: 'integer' } }, required: ['sport', 'matchKey', 'snapshotId'] } } }, async (req, reply) => {
    if (!featureEncendida('interfaz.seguimiento')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.seguimiento)' });
    try {
      return guardarInstantanea({ sport: String(req.body.sport) as SportId, matchKey: String(req.body.matchKey).slice(0, 200), snapshotId: Number(req.body.snapshotId) });
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });
  // E3: la nota de una guardada. Dato personal y editable; la instantánea no se toca.
  app.patch<{ Params: { id: string }; Body: { nota?: string | null } }>('/api/guardadas/:id', { schema: { tags: ['interfaz'], summary: 'Escribir, cambiar o borrar la nota de una estimación guardada (la instantánea no se toca)', body: { type: 'object', properties: { nota: { type: ['string', 'null'] } }, required: ['nota'] } } }, async (req, reply) => {
    if (!featureEncendida('interfaz.seguimiento')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.seguimiento)' });
    const nota = req.body.nota ?? null;
    if (nota != null && nota.trim().length > NOTA_MAX) return reply.code(400).send({ error: `la nota tiene más de ${NOTA_MAX} caracteres` });
    const g = anotarGuardada(Number(req.params.id), nota);
    return g ?? reply.code(404).send({ error: 'no existe esa estimación guardada' });
  });
  app.delete<{ Params: { id: string } }>('/api/guardadas/:id', { schema: { tags: ['interfaz'], summary: 'Quitar una estimación guardada (la instantánea no se toca)' } }, async (req, reply) => {
    if (!featureEncendida('interfaz.seguimiento')) return reply.code(404).send({ error: 'apagado (features.json: interfaz.seguimiento)' });
    if (!quitarGuardada(Number(req.params.id))) return reply.code(404).send({ error: 'no estaba guardada' });
    return { borrado: true };
  });
}
