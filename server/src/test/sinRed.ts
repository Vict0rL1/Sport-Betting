// Para procesos hijo de los tests que arrancan código de la app (servidor.candado.test.ts): `fetch` no
// sale a la red. No es setup.ts entero porque setup.ts cambia el DATA_DIR, y el test fija el suyo.
globalThis.fetch = (async (entrada: string | URL | Request) => {
  throw new Error(`tests: sin red (${String(entrada instanceof Request ? entrada.url : entrada)})`);
}) as typeof fetch;
