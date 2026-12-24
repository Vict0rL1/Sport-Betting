import { useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { fechaCompleta, valeAlConfirmar } from '../../lib/campoFecha';
import { useBorrador } from './useBorrador';

/** Tecleando, lo que se espera a la cifra siguiente: del 12 al 15 se pasa por el 1. */
const ESPERA_MS = 500;
const TECLAS_QUE_ESCRIBEN = /^(\d|ArrowUp|ArrowDown|Backspace|Delete)$/;

/**
 * Una fecha que vive en la URL (Partidos y Archivo). Lo que se elige o se borra en el calendario vale
 * al momento. Tecleada, solo cuando está entera (24-dic: la primera cifra del año ya era «el año 2»,
 * se aplicaba y el campo se vaciaba); vaciarla a mano vale al salir o con Intro. Lo que no se puede
 * aplicar se queda a la vista, marcado.
 */
export function CampoFecha({ valor, onCambio, etiqueta, className }: { valor: string; onCambio: (v: string) => void; etiqueta: string; className: string }) {
  const { t } = useI18n();
  const campo = useRef<HTMLInputElement>(null);
  const tecleando = useRef(false);
  const [mal, setMal] = useState(false);
  const { borrador, setBorrador, enviar, enviarTras, parar } = useBorrador(valor, onCambio, (v) => {
    setMal(false);
    // Una fecha a medias vale '' aunque se vean sus trozos: React no notaría nada que cambiar.
    if (campo.current) campo.current.value = v;
  });
  const confirmar = () => {
    const e = campo.current;
    if (!e) return;
    // Lo que ya está en la URL (un enlace a 1999, por ejemplo) no es un error por salir del campo.
    const vale = valeAlConfirmar(e.value, e.validity.badInput) || (e.value !== '' && e.value === valor);
    setMal(!vale);
    if (vale) enviar(e.value);
  };
  return (
    <>
      <input
        ref={campo}
        type="date"
        value={borrador}
        onChange={(e) => {
          const v = e.target.value;
          setBorrador(v);
          setMal(false);
          parar();
          if (!tecleando.current && valeAlConfirmar(v, e.target.validity.badInput)) enviar(v);
          else if (fechaCompleta(v)) enviarTras(v, ESPERA_MS);
        }}
        onKeyDown={(e) => {
          tecleando.current = !e.altKey && TECLAS_QUE_ESCRIBEN.test(e.key);
          if (e.key === 'Enter') confirmar();
        }}
        onKeyUp={() => (tecleando.current = false)}
        onBlur={() => {
          tecleando.current = false;
          confirmar();
        }}
        aria-label={etiqueta}
        aria-invalid={mal || undefined}
        title={mal ? t('fecha.sinAplicar') : undefined}
        className={`${className} aria-invalid:ring-2 aria-invalid:ring-(--status-critical)`}
      />
      {/* Solo para el lector de pantalla: un texto a la vista movería lo que se está pulsando. */}
      {mal && <span role="alert" className="sr-only">{t('fecha.sinAplicar')}</span>}
    </>
  );
}
