import { useBorrador } from './useBorrador';

/** Lo que se espera sin teclear antes de llevar el texto a la URL. */
const ESPERA_MS = 200;

/** La búsqueda de Partidos y del Archivo: se escribe en local y pasa a la URL al parar o con Intro. */
export function CampoBusqueda({ valor, onCambio, etiqueta, className }: { valor: string; onCambio: (v: string) => void; etiqueta: string; className: string }) {
  const { borrador, setBorrador, enviarTras } = useBorrador(valor, onCambio);
  return (
    <input
      type="search"
      value={borrador}
      onChange={(e) => {
        setBorrador(e.target.value);
        enviarTras(e.target.value, ESPERA_MS);
      }}
      onKeyDown={(e) => e.key === 'Enter' && enviarTras(e.currentTarget.value, 0)}
      placeholder={etiqueta}
      aria-label={etiqueta}
      className={className}
    />
  );
}
