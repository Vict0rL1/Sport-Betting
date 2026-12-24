// Leer y escribir JSON de la API desde las páginas nuevas (Fase 6), con el mensaje del servidor
// cuando falla —«apagado (features.json: …)» incluido— en vez de un «error» genérico.
import { useCallback, useEffect, useState } from 'react';

export interface Lectura<T> {
  datos: T | null;
  error: string | null;
  cargando: boolean;
  recargar: () => void;
}

/**
 * Los datos que se pueden enseñar (24-dic). Mientras llega otra dirección (un filtro nuevo, «Más») se
 * siguen viendo los de antes, para que la página no se vacíe y salte. Pero si esa petición falla ya no
 * son los que se han pedido: las filas de la NFL se quedaban debajo de «Tenis». Al recargar la misma
 * dirección, un fallo deja lo último que se leyó.
 *
 * `que` es lo que se pide, sin contar cuánto: «Ver más» en la Bandeja cambia la dirección, no los filtros, y
 * si falla las filas ya leídas siguen valiendo.
 */
export function datosVisibles<T>(leido: { que: string; datos: T } | null, que: string | null, error: string | null): T | null {
  if (!leido || (error != null && leido.que !== que)) return null;
  return leido.datos;
}

export function useJson<T>(url: string | null, que: string | null = url): Lectura<T> {
  const [leido, setLeido] = useState<{ que: string; datos: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!url) return;
    let vivo = true;
    setCargando(true);
    fetch(url)
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as T & { error?: string };
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        return j;
      })
      .then((j) => {
        if (!vivo) return;
        setLeido({ que: que ?? url, datos: j });
        setError(null);
      })
      .catch((e: Error) => vivo && setError(e.message))
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
  }, [url, n]); // eslint-disable-line react-hooks/exhaustive-deps -- `que` cambia siempre con la dirección
  const recargar = useCallback(() => setN((x) => x + 1), []);
  return { datos: datosVisibles(leido, que, error), error, cargando, recargar };
}

/** POST/PATCH/PUT con cuerpo JSON (o sin cuerpo). Lanza con el mensaje del servidor. */
export async function enviarJson<T>(url: string, metodo: 'POST' | 'PATCH' | 'PUT' | 'DELETE', cuerpo?: unknown): Promise<T> {
  const r = await fetch(url, {
    method: metodo,
    headers: cuerpo === undefined ? undefined : { 'content-type': 'application/json' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
