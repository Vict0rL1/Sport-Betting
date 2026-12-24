// El estado de las cuotas de UN deporte, en una línea, bajo «Actualizar» (investigación del 6-dic).
//
// Distingue lo que antes se veía igual: actualizando, al día, viejas, sin mercado (normal), en pausa
// por el presupuesto, error del proveedor (y cuándo se reintenta solo) y demostración. Siempre con la
// hora de las últimas cuotas REALES, y las viejas dichas como viejas: nunca pasan por actuales.
// Cuando llegan cuotas nuevas, avisa a la pestaña para que vuelva a leer sus partidos.
import { useEffect, useRef, useState } from 'react';
import { STATUS } from '../../lib/theme';
import { StatusMark } from '../icons';
import { useI18n, localeDe, type Clave } from '../../i18n';
import { formatearInstante } from '../../lib/zona';
import { alRenovarCuotas, suscribirEstado, type CuotasDeporte } from '../../lib/estadoCuotas';
import { alDiaDeVerdad, deportesConProblemas, textoCuotas } from '../../lib/textoCuotas';

export { haceTexto } from '../../lib/textoCuotas';

/** El estado de las cuotas de un deporte, compartido con la píldora (una sola lectura por pestaña). */
export function useCuotasDeporte(sport: string): CuotasDeporte | null {
  const [d, setD] = useState<CuotasDeporte | null>(null);
  useEffect(() => suscribirEstado((e) => setD(e.cuotasDeportes.find((x) => x.sport === sport) ?? null)), [sport]);
  return d;
}

export function AvisoCuotas({ sport, onRenovadas }: { sport: string; onRenovadas?: () => void }) {
  const { t, idioma } = useI18n();
  const d = useCuotasDeporte(sport);
  // La última versión de la función, sin volver a suscribirse en cada render.
  const alRenovar = useRef(onRenovadas);
  alRenovar.current = onRenovadas;
  useEffect(() => alRenovarCuotas(sport, () => alRenovar.current?.()), [sport]);
  // El «hace 3 min» envejece solo: se vuelve a pintar cada minuto.
  const [, setTic] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setTic((n) => n + 1), 60_000);
    return () => clearInterval(i);
  }, []);
  // Mientras llega el estado, la línea guarda su sitio: aparecer después empujaba todo lo de debajo
  // (ui-tester, 6-dic: hasta 26 px a 1280).
  if (!d) return <p aria-hidden className="mt-2 min-h-[1.15rem] text-[13px] leading-snug" />;
  if (d.estado === 'sin_datos') return null;
  const hora = (iso: string) => formatearInstante(iso, localeDe(idioma), { hour: '2-digit', minute: '2-digit' });
  const { texto, nivel } = textoCuotas(d, t, hora);
  const estado = alDiaDeVerdad(d).estado;
  const color = nivel === 'ok' ? STATUS.good : nivel === 'aviso' ? STATUS.warning : nivel === 'error' ? STATUS.critical : 'var(--ink-muted)';
  return (
    <p role="status" aria-live="polite" data-testid={`aviso-cuotas-${sport}`} data-estado={estado} className="mt-2 text-[13px] leading-snug text-(--ink-soft)">
      {nivel === 'neutro' ? (
        <span aria-hidden className={`mr-1.5 inline-block h-2 w-2 rounded-full align-middle ${estado === 'actualizando' ? 'animate-pulse' : ''}`} style={{ backgroundColor: color }} />
      ) : (
        <StatusMark estado={nivel} color={color} size={13} />
      )}
      {texto}
    </p>
  );
}

/**
 * Fuera de las pestañas de deporte (Destacados, Mi selección, Partidos) también se ven precios: si los de
 * algún deporte no son actuales, se dice aquí, con sus nombres (advisor, 6-dic). Sin problemas, nada.
 */
export function AvisoCuotasGlobal() {
  const { t } = useI18n();
  const [sports, setSports] = useState<string[]>([]);
  useEffect(() => suscribirEstado((e) => setSports(deportesConProblemas(e.cuotasDeportes ?? []))), []);
  if (sports.length === 0) return null;
  const nombres = sports.map((s) => t(`deporte.${s}` as Clave)).join(', ');
  return (
    <p role="status" data-testid="aviso-cuotas-global" className="mb-3 text-[13px] leading-snug text-(--ink-soft)">
      <StatusMark estado="aviso" color={STATUS.warning} size={13} />
      {t('cuotas.global', { deportes: nombres })}
    </p>
  );
}
