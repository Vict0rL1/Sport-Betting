// Los canales de notificación (Fase 3.6): cada uno sabe si está configurado (qué variable le
// falta) y cómo enviar un mensaje. Ninguno lanza al enviar: devuelve ok/error y el registro
// lo anota. Telegram y el webhook usan `fetch`; el correo, nodemailer; Web Push, web-push.

import https from 'node:https';

export interface Mensaje {
  titulo: string;
  cuerpo: string;
  /** Ruta de la app a abrir (p. ej. `/partido/football/<id>?clave=<match_key>`). */
  url?: string | null;
  /**
   * Una clave de idempotencia (la misma en cada intento de este aviso). El webhook la manda en
   * `Idempotency-Key`; los demás canales no tienen dónde (notifications/index.ts).
   */
  id?: string;
}

export interface ResultadoEnvio {
  ok: boolean;
  error: string | null;
  /** Cuántos destinatarios (Web Push: suscripciones). */
  destinatarios?: number;
}

export interface Canal {
  nombre: 'telegram' | 'webhook' | 'email' | 'webpush';
  descripcion: string;
  /** Variables de entorno que faltan para que funcione; vacío = configurado. */
  falta: (entorno: NodeJS.ProcessEnv) => string[];
  enviar: (m: Mensaje, entorno: NodeJS.ProcessEnv, f: typeof fetch) => Promise<ResultadoEnvio>;
}

const faltan = (entorno: NodeJS.ProcessEnv, vars: string[]) => vars.filter((v) => !entorno[v]?.trim());

/**
 * Tiempo máximo de un envío. Los canales van uno detrás de otro: sin él, un receptor que acepta la
 * conexión y no contesta retenía a los demás y al trabajo que envía lo aplazado (24-dic).
 */
const TIEMPO_ENVIO_MS = 15_000;
let tiempoEnvioMs = TIEMPO_ENVIO_MS;
/** Para los tests: otro tiempo máximo (null vuelve al de siempre). */
export function fijarTiempoEnvio(ms: number | null): void {
  tiempoEnvioMs = ms ?? TIEMPO_ENVIO_MS;
}

async function leerError(res: Response): Promise<string> {
  return `HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`;
}

export const telegram: Canal = {
  nombre: 'telegram',
  descripcion: 'Mensaje a un chat de Telegram desde un bot (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID).',
  falta: (e) => faltan(e, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']),
  enviar: async (m, e, f) => {
    try {
      // Texto plano, sin parse_mode, como el asistente (telegram/asistente.ts): con «Markdown», un «_» sin
      // pareja («no such table: nhl_games») es un 400 y el aviso del fallo no llegaba (24-dic).
      const res = await f(`https://api.telegram.org/bot${e.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: e.TELEGRAM_CHAT_ID, text: `${m.titulo}\n${m.cuerpo}`, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(tiempoEnvioMs),
      });
      return res.ok ? { ok: true, error: null } : { ok: false, error: await leerError(res) };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },
};

/** Discord y Slack aceptan `{ content }` / `{ text }`; se mandan los dos y cada uno lee el suyo. */
export const webhook: Canal = {
  nombre: 'webhook',
  descripcion: 'POST JSON a una URL (Discord, Slack o cualquier receptor): WEBHOOK_URL.',
  falta: (e) => faltan(e, ['WEBHOOK_URL']),
  enviar: async (m, e, f) => {
    try {
      const texto = `**${m.titulo}**\n${m.cuerpo}`;
      // Con clave, el receptor puede descartar un duplicado (la entrega es «al menos una vez»).
      const headers: Record<string, string> = { 'content-type': 'application/json', ...(m.id ? { 'idempotency-key': m.id } : {}) };
      const res = await f(e.WEBHOOK_URL!, { method: 'POST', headers, body: JSON.stringify({ content: texto, text: texto, titulo: m.titulo, cuerpo: m.cuerpo, url: m.url ?? null }), signal: AbortSignal.timeout(tiempoEnvioMs) });
      return res.ok ? { ok: true, error: null } : { ok: false, error: await leerError(res) };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },
};

/**
 * Las opciones del transporte SMTP (D17 de la revisión del 8 de octubre de 2026).
 *
 * 465 es TLS desde el primer byte (`secure`). En cualquier otro puerto se EXIGE STARTTLS
 * (`requireTLS`): antes era opcional, y si el servidor no lo ofrecía —o alguien en medio lo
 * quitaba— usuario y contraseña viajaban en claro. Para un relé local sin TLS (el 25 de la
 * propia máquina) hay que decirlo: SMTP_TLS=off.
 */
export function opcionesSmtp(e: Record<string, string | undefined>) {
  const port = Number(e.SMTP_PORT) || 587;
  const sinTls = e.SMTP_TLS?.trim().toLowerCase() === 'off';
  return {
    host: e.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465 && !sinTls,
    auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS ?? '' } : undefined,
  };
}

export const email: Canal = {
  nombre: 'email',
  descripcion: 'Correo por SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_TO).',
  falta: (e) => faltan(e, ['SMTP_HOST', 'SMTP_FROM', 'SMTP_TO']),
  enviar: async (m, e) => {
    try {
      const { default: nodemailer } = await import('nodemailer');
      // Los límites de nodemailer son de hasta diez minutos, y un servidor que saluda y calla retenía al guion que ya
      // había fallado (revisión de seguridad, 24-dic). El reloj cuenta el envío entero, como en Web Push.
      const transporte = nodemailer.createTransport({ ...opcionesSmtp(e), connectionTimeout: tiempoEnvioMs, greetingTimeout: tiempoEnvioMs, socketTimeout: tiempoEnvioMs });
      let reloj: NodeJS.Timeout | undefined;
      try {
        const tarde = new Promise<never>((_, no) => (reloj = setTimeout(() => no(new Error('timeout')), tiempoEnvioMs)));
        const envio = transporte.sendMail({ from: e.SMTP_FROM, to: e.SMTP_TO, subject: m.titulo, text: m.cuerpo + (m.url ? `\n\n${m.url}` : '') });
        envio.catch(() => undefined); // si gana el reloj, su fallo posterior ya no le importa a nadie
        await Promise.race([envio, tarde]);
      } finally {
        clearTimeout(reloj);
        transporte.close();
      }
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },
};

export interface SuscripcionPush {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Web Push necesita las suscripciones; se las pasa el índice (vienen de la base). */
export function webpush(suscripciones: () => SuscripcionPush[], onFallo: (endpoint: string, definitivo: boolean) => void): Canal {
  return {
    nombre: 'webpush',
    descripcion: 'Notificaciones del navegador (Web Push con VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT).',
    falta: (e) => faltan(e, ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']),
    enviar: async (m, e) => {
      const subs = suscripciones();
      if (subs.length === 0) return { ok: false, error: 'ningún navegador suscrito', destinatarios: 0 };
      try {
        const { default: wp } = await import('web-push');
        wp.setVapidDetails(e.VAPID_SUBJECT!, e.VAPID_PUBLIC_KEY!, e.VAPID_PRIVATE_KEY!);
        let ok = 0;
        const errores: string[] = [];
        for (const s of subs) {
          // El `timeout` de web-push no vale de límite: mira el silencio del socket (medido: tarda el doble si no
          // contesta nada, y no corta a quien manda un byte de vez en cuando). El reloj cuenta el envío entero,
          // y con un agente propio la conexión se cierra al acabar, en vez de quedarse abierta.
          const agente = new https.Agent();
          let reloj: NodeJS.Timeout | undefined;
          try {
            const tarde = new Promise<never>((_, no) => (reloj = setTimeout(() => no(new Error('timeout')), tiempoEnvioMs)));
            await Promise.race([wp.sendNotification(s, JSON.stringify({ title: m.titulo, body: m.cuerpo, url: m.url ?? '/' }), { TTL: 3600, agent: agente }), tarde]);
            ok++;
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            onFallo(s.endpoint, status === 404 || status === 410);
            errores.push(`${status ?? '?'}`);
          } finally {
            clearTimeout(reloj);
            agente.destroy();
          }
        }
        return ok > 0 ? { ok: true, error: errores.length ? `${errores.length} fallo(s): ${errores.join(', ')}` : null, destinatarios: ok } : { ok: false, error: `ninguna entrega (${errores.join(', ')})`, destinatarios: 0 };
      } catch (err) {
        return { ok: false, error: (err as Error).message, destinatarios: 0 };
      }
    },
  };
}
