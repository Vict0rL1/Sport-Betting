// El enlace a la página del partido (Fase 5.11), en cada tarjeta. En la propia página no sale, ni
// dentro del panel lateral de Partidos, que ya lleva «Abrir la página completa» (auditoría de la fase D).
import { createContext, useContext } from 'react';
import { Link, useLocation } from 'react-router';
import { rutaPartido } from '../../rutas';
import { useI18n } from '../../i18n';

/** Lo pone el panel lateral de Partidos alrededor de la ficha. */
export const DentroDelPanel = createContext(false);

export function EnlacePartido({ sport, id, clave }: { sport: string; id: string; clave?: string | null }) {
  const { pathname } = useLocation();
  const enPanel = useContext(DentroDelPanel);
  const { t } = useI18n();
  if (pathname.startsWith('/partido/') || enPanel) return null;
  return (
    <Link to={`${rutaPartido(sport, id)}${clave ? `?clave=${encodeURIComponent(clave)}` : ''}`} className="toque inline-flex min-h-6 items-center text-[13px] [--toque-y:4px] text-(--ink-soft) underline-offset-2 hover:text-(--ink-strong) hover:underline">
      {t('enlace.abrirPartido')}
    </Link>
  );
}
