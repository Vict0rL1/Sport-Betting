// Entrar, salir y ver las sesiones abiertas.
//
//   GET  /api/auth/me                  ¿hay auth? ¿estoy dentro? ¿pide segundo factor?
//   POST /api/auth/login               { password, codigo? } → cookie de sesión
//   POST /api/auth/logout              revoca la sesión de la cookie
//   GET  /api/auth/sessions            las sesiones vivas (la actual marcada)
//   POST /api/auth/sessions/:id/revoke cierra otra sesión
//   POST /api/auth/sessions/revoke-others cierra todas menos la actual (lote I, I4)
//
// `login` y `me` están exentas de la puerta (auth.ts); las demás van detrás.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthRuntime } from '../auth.ts';
import { direccionDe } from '../auth.ts';
import { igual } from '../auth/compare.ts';
import { pasoTotp } from '../auth/totp.ts';
import { crearSesion, materialDeEntrada, revocarLasDemas, revocarPorToken, revocarSesion, sesionDe, sesionesActivas, SESION_DIAS } from '../auth/sessions.ts';
import { borrarCookieSesion, ponerCookieSesion, tokenDeSesion } from '../auth/cookies.ts';
import { featureEncendida } from '../features.ts';

export function registerAuthRoutes(runtime: AuthRuntime) {
  return async function (app: FastifyInstance): Promise<void> {
    const { config, limite } = runtime;
    // El secreto ya viene en la configuración (del entorno con el que se construyó la app):
    // no se vuelve a leer process.env, para que la app sea la misma en tests y en producción.
    const totpActivo = () => featureEncendida('auth.totp') && !!config.totpSecret;
    // Con qué se entra ahora: una sesión vale solo para la entrada con la que se abrió (lote H, H2).
    const entrada = () => materialDeEntrada(config, totpActivo());
    // `runtime.ultimoPaso`: un código que abrió una sesión, y los anteriores, ya no abren otra. Sin esto, uno
    // visto por encima del hombro valía unos 90 s más (24-dic).

    app.get('/me', async (req) => {
      if (!config.activa) return { auth: false, dentro: true, totp: false, sesiones: false };
      const s = featureEncendida('auth.sesiones') ? sesionDe(tokenDeSesion(req), entrada()) : null;
      // El usuario solo a quien ya ha entrado (G12, lote G): no es la contraseña, pero es la mitad
      // de lo que se prueba en la entrada, y quien no ha entrado no tiene por qué saberlo.
      return { auth: true, dentro: !!s, totp: totpActivo(), sesiones: featureEncendida('auth.sesiones'), sesionId: s?.id ?? null, ...(s ? { usuario: config.usuario } : {}) };
    });

    app.post<{ Body: { password?: unknown; codigo?: unknown } }>('/login', async (req, reply) => {
      if (!config.activa) return { ok: true, nota: 'la autenticación no está activa en este servidor' };
      if (!featureEncendida('auth.sesiones')) return reply.code(404).send({ error: 'Las sesiones están apagadas (features.json); usa Basic Auth.' });
      const ip = direccionDe(req, config.produccion);
      const espera = limite.bloqueadaSegundos(ip);
      if (espera > 0) return reply.code(429).header('retry-after', String(espera)).send({ error: `Demasiados intentos. Espera ${espera} s.` });

      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const codigo = typeof req.body?.codigo === 'string' ? req.body.codigo : '';
      // Las dos comprobaciones siempre, por el mismo motivo que en Basic Auth.
      const okClave = igual(password, config.password);
      const paso = totpActivo() ? pasoTotp(config.totpSecret, codigo) : null;
      const okTotp = totpActivo() ? paso !== null && paso > (runtime.ultimoPaso ?? -1) : true;
      if (!(okClave && okTotp)) {
        // Un código ya gastado (el segundo dispositivo del dueño) no cuenta: ver auth.ts.
        const bloqueo = paso !== null && paso <= (runtime.ultimoPaso ?? -1) ? 0 : limite.fallo(ip);
        if (bloqueo > 0) return reply.code(429).header('retry-after', String(bloqueo)).send({ error: `Demasiados intentos. Espera ${bloqueo} s.` });
        // Con TOTP, un solo mensaje (lote H, H3): «Código incorrecto» decía que la contraseña era buena.
        return reply.code(401).send({ error: totpActivo() ? 'Contraseña o código incorrectos' : 'Contraseña incorrecta', totp: totpActivo() });
      }
      // Solo se gasta al entrar: con la contraseña mal escrita, el mismo código vale para corregirla.
      if (paso !== null) runtime.ultimoPaso = paso;
      limite.acierto(ip);
      const { token, id } = crearSesion({ userAgent: req.headers['user-agent'], ip }, entrada());
      ponerCookieSesion(req, reply, token, SESION_DIAS * 86_400, config.produccion);
      return { ok: true, sesionId: id };
    });

    app.post('/logout', async (req, reply) => {
      const token = tokenDeSesion(req);
      if (token) revocarPorToken(token);
      borrarCookieSesion(reply);
      return { ok: true };
    });

    app.get('/sessions', async (req: FastifyRequest) => {
      const actual = (req as FastifyRequest & { sesion?: { id: number } }).sesion?.id ?? null;
      return { actual, sesiones: sesionesActivas().map((s) => ({ ...s, actual: s.id === actual })) };
    });

    // Solo desde una sesión: con Basic Auth no hay «la actual» que dejar abierta.
    app.post('/sessions/revoke-others', async (req, reply) => {
      const actual = (req as FastifyRequest & { sesion?: { id: number } }).sesion?.id ?? null;
      if (actual === null) return reply.code(400).send({ error: 'Solo desde una sesión abierta en la pantalla.' });
      return { ok: true, cerradas: revocarLasDemas(actual) };
    });

    app.post<{ Params: { id: string } }>('/sessions/:id/revoke', async (req, reply) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return reply.code(400).send({ error: 'id inválido' });
      const actual = (req as FastifyRequest & { sesion?: { id: number } }).sesion?.id ?? null;
      const ok = revocarSesion(id);
      if (ok && id === actual) borrarCookieSesion(reply);
      return { ok, eraLaActual: id === actual };
    });
  };
}
