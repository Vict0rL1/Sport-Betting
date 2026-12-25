// La prueba de carga mira el p95. Si las peticiones que van a la vez son el 5 % o más de la muestra, una sola pausa del
// servidor decide el resultado: con 60 de 6 en 6, el 25-dic la CI falló por una de 268 ms en una ruta que tarda 2,4.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('una sola pausa no decide el p95 de la prueba de carga', () => {
  const p = JSON.parse(fs.readFileSync(new URL('../../../config/presupuestos.json', import.meta.url), 'utf8')) as { peticiones: number; concurrencia: number };
  const masLentasQueCaben = p.peticiones - Math.ceil(0.95 * p.peticiones);
  assert.ok(p.concurrencia <= masLentasQueCaben, `${p.concurrencia} a la vez y solo caben ${masLentasQueCaben} lentas de ${p.peticiones}`);
});
