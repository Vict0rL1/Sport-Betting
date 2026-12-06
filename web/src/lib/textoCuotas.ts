// El texto del estado de las cuotas de un deporte (investigación del 6-dic): puro, para poder
// probarlo sin navegador. Lo usan el aviso de cada pestaña y la píldora de estado.
import type { Clave, Traducir } from '../i18n';
import type { CuotasDeporte } from './estadoCuotas';

const CAUSAS = new Set(['sin_red', 'error_proveedor', 'limite_ritmo', 'respuesta_invalida', 'clave_invalida', 'sin_creditos', 'parametros_invalidos', 'deporte_desconocido', 'fuente_falla']);

export function haceTexto(t: Traducir, iso: string | null): string {
  if (!iso) return t('estado.nunca');
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(min)) return t('estado.desconocido');
  if (min < 1) return t('estado.ahoraMismo');
  if (min < 60) return t('estado.haceMin', { n: min });
  const h = Math.round(min / 60);
  if (h < 48) return t('estado.haceH', { n: h });
  return t('estado.haceDias', { n: Math.round(h / 24) });
}

export const causaTexto = (t: Traducir, causa: string | null): string => t((causa && CAUSAS.has(causa) ? `cuotas.causa.${causa}` : 'cuotas.causa.otro') as Clave);

/**
 * Una frase por estado. Las cuotas viejas se dicen viejas en TODOS los estados que las enseñan
 * (actualizando, en pausa, error): nunca pasan por actuales.
 */
export function textoCuotas(d: CuotasDeporte, t: Traducir, hora: (iso: string) => string): { texto: string; nivel: 'ok' | 'aviso' | 'error' | 'neutro' } {
  const hace = haceTexto(t, d.ultimaConCuotas);
  // Lo viejo se cuenta por el precio MÁS VIEJO a la vista: una liga que no contestó conserva los suyos
  // aunque otra del mismo deporte acabe de contestar (quant-reviewer, 6-dic).
  const haceViejo = haceTexto(t, d.masAntigua ?? d.ultimaConCuotas);
  const ultimas = d.ultimaConCuotas ? (d.viejas ? t('cuotas.ultimasViejas', { hace: haceViejo }) : t('cuotas.ultimas', { hace })) : '';
  switch (d.estado) {
    case 'actualizando':
      return { texto: t('cuotas.actualizando') + (d.ultimaConCuotas ? (d.viejas ? t('cuotas.mientrasViejas', { hace: haceViejo }) : t('cuotas.mientras', { hace })) : ''), nivel: 'neutro' };
    case 'al_dia':
      return { texto: t('cuotas.alDia', { hace }), nivel: 'ok' };
    case 'viejas':
      return { texto: t('cuotas.viejas', { hace: haceViejo, horas: d.viejasTrasHoras }), nivel: 'aviso' };
    case 'sin_mercado':
      return { texto: t('cuotas.sinMercado') + (d.ultimaRespuesta ? t('cuotas.consultado', { hace: haceTexto(t, d.ultimaRespuesta) }) : ''), nivel: 'neutro' };
    case 'frenado':
      // Cada freno pide algo distinto: el ritmo mensual se salta abriendo la app; el tope de «al abrir»
      // y la reserva, solo con «Actualizar» (quant-reviewer, 6-dic).
      return {
        texto: t(d.causa === 'tope_uso' ? 'cuotas.frenadoTope' : d.causa === 'reserva' ? 'cuotas.frenadoReserva' : 'cuotas.frenado') + ultimas,
        nivel: 'aviso',
      };
    case 'error':
      return {
        texto: t('cuotas.error', { causa: causaTexto(t, d.causa) }) + (d.proximoReintento ? t('cuotas.reintento', { hora: hora(d.proximoReintento) }) : t('cuotas.sinReintento')) + ultimas,
        nivel: 'error',
      };
    case 'sin_clave':
      return { texto: t('cuotas.sinClave'), nivel: 'aviso' };
    case 'sin_consultar':
    case 'sin_datos':
    default:
      return { texto: t('cuotas.sinConsultar'), nivel: 'neutro' };
  }
}

