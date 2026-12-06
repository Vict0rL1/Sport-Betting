// La píldora de estado global (Fase 5.4): modo de cuotas, frescura de datos por deporte,
// última actualización de resultados y cuota restante. Una por app, no un aviso por pestaña:
// la misma información repetida cinco veces parecía cinco problemas distintos.

import { useEffect, useRef, useState } from 'react';
import { STATUS, tenido } from '../../lib/theme';
import { StatusMark } from '../icons';
import { useI18n, type Clave, type Traducir } from '../../i18n';
import { useDialogo } from '../ui/useDialogo';
import { diaDeCalendario } from '../../lib/zona';
import { suscribirEstado, type EstadoGlobal } from '../../lib/estadoCuotas';
import { haceTexto } from './AvisoCuotas';
import { alDiaDeVerdad, cuotasConProblemas } from '../../lib/textoCuotas';

type Estado = EstadoGlobal;

const DEPORTES = new Set(['tennis', 'football', 'basketball', 'baseball', 'nfl', 'nhl', 'ufc']);
const nombreDe = (t: Traducir, sport: string) => (DEPORTES.has(sport) ? t(`deporte.${sport}` as Clave) : sport);

const hace = haceTexto;

function diasDesde(iso: string | null): number | null {
  if (!iso) return null;
  const d = (Date.now() - Date.parse(iso)) / 86_400_000;
  return Number.isFinite(d) ? Math.floor(d) : null;
}

/**
 * El estado global, compartido con el aviso de cuotas de cada pestaña (lib/estadoCuotas.ts): una
 * lectura por pestaña, y al cargar o volver a la app, el aviso de presencia que renueva las cuotas
 * viejas.
 */
export function useEstadoGlobal(): Estado | null {
  const [e, setE] = useState<Estado | null>(null);
  useEffect(() => suscribirEstado(setE), []);
  return e;
}

/** El resumen de una palabra y su color: lo peor que haya manda. */
export function resumenEstado(e: Estado, t: Traducir): { texto: string; color: string; nivel: 'ok' | 'aviso' | 'error' } {
  const viejo = e.deportes.some((d) => (diasDesde(d.datosHasta) ?? 0) > 7 && d.proximos > 0);
  // Cuotas viejas, en pausa o con error en algún deporte: «revisar», nunca «al día».
  const cuotasMal = cuotasConProblemas(e.cuotasDeportes ?? []);
  if (e.trabajosConError > 0 || e.cuotas.error) return { texto: t('estado.conErrores'), color: STATUS.critical, nivel: 'error' };
  if (e.cuotas.modo === 'demo') return { texto: t('estado.demo'), color: STATUS.warning, nivel: 'aviso' };
  if (viejo || cuotasMal || (e.cuotas.restantes != null && e.cuotas.restantes < 50)) return { texto: t('estado.realAtencion'), color: STATUS.warning, nivel: 'aviso' };
  return { texto: t('estado.real'), color: STATUS.good, nivel: 'ok' };
}

export default function StatusPill({ compacto = false }: { compacto?: boolean }) {
  const e = useEstadoGlobal();
  const [abierto, setAbierto] = useState(false);
  const { t, idioma } = useI18n();
  const dialogo = useRef<HTMLDivElement>(null);
  useDialogo(abierto, () => setAbierto(false), dialogo, { bloquear: false });
  // La compacta (la de la cabecera del móvil) guarda su sitio mientras llega el estado (N14, lote N):
  // entre 284 y 316 px, al llegar le quitaba al nombre de la app el sitio que le quedaba y lo partía
  // en dos líneas. En el móvil es solo el punto, así que su caja se sabe; en el escritorio lleva texto.
  if (!e) {
    if (!compacto) return null;
    return (
      <div aria-hidden className="invisible">
        <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium">
          <span className="h-2 w-2 shrink-0" />
        </span>
      </div>
    );
  }
  const r = resumenEstado(e, t);
  const loc = idioma === 'en' ? 'en-GB' : 'es';
  return (
    <div className="relative">
      <button
        onClick={() => setAbierto((o) => !o)}
        aria-expanded={abierto}
        aria-label={t('estado.aria', { texto: r.texto })}
        data-testid="status-pill"
        className="toque inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] [--toque-y:13px] font-medium text-(--ink-body) transition hover:bg-(--raised)"
        style={{ borderColor: tenido(r.color, 40) }}
      >
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: r.color }} />
        <span className={compacto ? 'sr-only sm:not-sr-only' : ''}>{r.texto}</span>
      </button>
      {abierto && (
        <div ref={dialogo} role="dialog" aria-modal="true" aria-label={t('estado.dialogo')} className={`absolute ${compacto ? 'right-0' : 'left-0'} z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-(--line) bg-(--surface-card) p-3 text-[12px] leading-relaxed text-(--ink-soft) shadow-xl`}>
          <p className="mb-1 font-semibold text-(--ink-strong)">
            <StatusMark estado={r.nivel === 'ok' ? 'ok' : r.nivel === 'aviso' ? 'aviso' : 'error'} color={r.color} />
            {r.texto}
          </p>
          <p>
            {e.cuotas.modo === 'demo'
              ? t('estado.demoTexto')
              : t('estado.realTexto', {
                  restantes:
                    e.cuotas.restantes == null
                      ? ''
                      : e.cuotas.plan
                        ? t('estado.restantesDe', { n: e.cuotas.restantes, plan: e.cuotas.plan.toLocaleString(loc) })
                        : t('estado.restantes', { n: e.cuotas.restantes }),
                  consultadas: e.cuotas.ultimaConsulta ? t('estado.consultadas', { hace: hace(t, e.cuotas.ultimaConsulta) }) : '',
                })}
            {e.cuotas.error && <span style={{ color: STATUS.critical }}> {e.cuotas.error}</span>}
          </p>
          <ul className="mt-2 space-y-0.5">
            {e.deportes.map((d) => {
              const dias = diasDesde(d.datosHasta);
              return (
                <li key={d.sport} className="flex justify-between gap-2">
                  <span className="text-(--ink-body)">{nombreDe(t, d.sport)}</span>
                  <span className="text-right">
                    {d.datosHasta ? `${t('estado.datosHasta', { fecha: (diaDeCalendario(d.datosHasta) ?? new Date(d.datosHasta)).toLocaleDateString(loc) })}${dias != null && dias > 7 ? t('estado.dias', { n: dias }) : ''}` : t('estado.sinArchivo')} · {t('estado.proximos', { n: d.proximos })}
                  </span>
                </li>
              );
            })}
          </ul>
          {(e.cuotasDeportes ?? []).some((d) => d.estado !== 'sin_datos') && (
            <>
              <p className="mt-2 font-medium text-(--ink-body)">{t('estado.cuotasTitulo')}</p>
              <ul className="space-y-0.5" data-testid="estado-cuotas">
                {e.cuotasDeportes
                  .filter((d) => d.estado !== 'sin_datos')
                  .map(alDiaDeVerdad)
                  .map((d) => (
                    <li key={d.sport} className="flex justify-between gap-2" data-estado={d.estado}>
                      <span className="text-(--ink-body)">{nombreDe(t, d.sport)}</span>
                      <span className="text-right" style={d.estado === 'error' ? { color: STATUS.critical } : d.estado === 'viejas' || d.estado === 'frenado' ? { color: STATUS.warning } : undefined}>
                        {t(`cuotas.corto.${d.estado}` as Clave, { hace: hace(t, d.estado === 'viejas' ? (d.masAntigua ?? d.ultimaConCuotas) : d.ultimaConCuotas) })}
                      </span>
                    </li>
                  ))}
              </ul>
            </>
          )}
          <p className="mt-2">
            {t('estado.resultados', { cuando: e.resultados.ultima ? `${hace(t, e.resultados.ultima)}${e.resultados.estado && e.resultados.estado !== 'ok' ? ` (${e.resultados.estado})` : ''}` : t('estado.sinPasada') })} ·{' '}
            {t('estado.copia', { cuando: hace(t, e.copia.ultima) })}
            {e.errores24h > 0 && t('estado.errores24h', { n: e.errores24h })}
            {e.trabajosConError > 0 && t('estado.trabajosError', { n: e.trabajosConError })}
          </p>
          <a href="/confianza/diagnostico" className="mt-2 inline-block text-(--ink-body) underline-offset-2 hover:underline">
            {t('estado.verDiagnostico')}
          </a>
        </div>
      )}
    </div>
  );
}
