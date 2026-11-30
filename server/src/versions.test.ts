import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './test/setup.ts';

const { fingerprint, versionsFor, stampPredictionVersions, _resetVersionCache, MODEL_FILES } = await import('./versions.ts');
const { getDb } = await import('./db.ts');

test('la huella cambia si cambia UN byte, y no cambia si no cambia nada', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huella-'));
  const f = path.join(dir, 'modelo.ts');
  fs.writeFileSync(f, 'export const K = 20;\n');
  const a = fingerprint([f]);
  assert.equal(fingerprint([f]), a);
  fs.writeFileSync(f, 'export const K = 21;\n');
  assert.notEqual(fingerprint([f]), a);
  assert.match(a, /^[0-9a-f]{12}$/);
});

test('versiones de los cinco deportes, con el formato esperado', () => {
  _resetVersionCache();
  for (const s of ['tennis', 'football', 'basketball', 'baseball', 'nfl'] as const) {
    const v = versionsFor(s);
    assert.match(v.model_version, new RegExp(`^${s}-[0-9a-f]{12}$`));
    assert.match(v.model_config_version, /^[0-9a-f]{12}$/);
    assert.match(v.calibration_version, /^[0-9a-f]{12}$/);
    assert.match(v.strategy_version, /^[0-9a-f]{12}$/);
    assert.ok(v.data_version.length > 0);
  }
  // Modelos distintos, huellas distintas: un cambio en el fútbol no mueve la del tenis.
  assert.notEqual(versionsFor('tennis').model_version.split('-')[1], versionsFor('football').model_version.split('-')[1]);
});

// Todo lo que corre al predecir está en la huella, salvo lo que no puede mover un número (revisión de
// quant-reviewer de la propuesta 4: el blend, la calibración, el de-vig y los repos quedaban fuera, y
// cambiarlos movía la cifra publicada sin cambiar ninguna versión).
const SIN_HUELLA: [RegExp, string][] = [
  [/^db(\.ts$|\/)/, 'la base de datos: conexión, capas y migraciones'],
  [/(^|\/)(policy)?[sS]chema\.ts$/, 'definiciones de tablas, que db.ts carga todas'],
  [/^(config|features|freshness|types)\.ts$/, 'configuración, interruptores, frescura y tipos'],
  [/^(security\/errors|auth\/sessions|prematch\/tiempo)\.ts$/, 'infraestructura que arrastra db.ts'],
  [/^(football\/ingest|baseball\/ingest)\//, 'ingestas que arrastran las migraciones de db.ts'],
  [/^numeros\.ts$/, 'formato de cifras para texto'],
  [/^explicaciones\//, 'el catálogo de frases'],
  [/\/explicar\.ts$/, 'el resumen de la tarjeta (propuesta 4)'],
  [/^nhl\/equipos\.ts$/, 'nombres de equipos'],
  [/^(experiments\/registry|evaluation\/metrics|evaluation\/sample)\.ts$/, 'informes de evaluación de la UFC; no entran en la predicción'],
];
const DIR_DEPORTE: Record<string, string> = { tennis: 'model', football: 'football', basketball: 'basketball', baseball: 'baseball', nfl: 'nfl', nhl: 'nhl', ufc: 'ufc' };
const SRC_DIR = import.meta.dirname;
/** Los imports de código (no los de solo tipos) relativos de un fichero, como rutas desde src/. */
function importsDe(f: string): { ruta: string; nombres: string }[] {
  const texto = fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
  const out: { ruta: string; nombres: string }[] = [];
  for (const m of texto.matchAll(/^\s*(?:import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+'(\.[^']+)'/gm)) {
    if (/^\{\s*(type\s+\w+\s*,?\s*)+\}$/.test(m[1].trim())) continue;
    out.push({ ruta: path.posix.normalize(path.posix.join(path.posix.dirname(f), m[2])), nombres: m[1] });
  }
  for (const m of texto.matchAll(/^\s*import\s+'(\.[^']+)'/gm)) out.push({ ruta: path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])), nombres: '' });
  return out;
}

test('la huella cubre todo el código que corre al predecir, menos lo que no mueve números', () => {
  for (const [sport, files] of Object.entries(MODEL_FILES)) {
    const dir = DIR_DEPORTE[sport];
    assert.ok(files.includes(`${dir}/predict.ts`), `${sport}: predict.ts en la huella`);
    const vistos = new Set<string>();
    const cola = [`${dir}/predict.ts`, ...files];
    while (cola.length) {
      const f = cola.pop()!;
      if (vistos.has(f)) continue;
      vistos.add(f);
      assert.ok(fs.existsSync(path.join(SRC_DIR, f)), `${sport}: ${f} existe (un fichero que falta cuenta como «(falta)» en la huella)`);
      for (const d of importsDe(f)) cola.push(d.ruta);
    }
    const fuera = [...vistos].filter((f) => !files.includes(f) && !SIN_HUELLA.some(([re]) => re.test(f)));
    assert.deepEqual(fuera, [], `${sport}: corre al predecir y no está en la huella`);
    for (const f of files) assert.ok(!/explicar\.ts$|^explicaciones\//.test(f), `${sport}: ${f} es texto y no debe abrir versiones`);
  }
});

test('predict.ts solo toma de explicar.ts el resumen: nada de lo que va fuera de él sale de un fichero sin huella', () => {
  for (const dir of Object.values(DIR_DEPORTE)) {
    assert.ok(fs.existsSync(path.join(SRC_DIR, dir, 'explicar.ts')), `${dir}: tiene su explicar.ts`);
    for (const d of importsDe(`${dir}/predict.ts`).filter((x) => x.ruta.endsWith('/explicar.ts'))) {
      const nombres = d.nombres.replace(/[{}]/g, '').split(',').map((x) => x.trim()).filter(Boolean);
      for (const n of nombres) assert.match(n, /^(resumen\w+|buildSummary)$/, `${dir}/predict.ts toma «${n}» de explicar.ts`);
    }
  }
});

const db = getDb();
const alta = (key: string) =>
  db
    .prepare(
      `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at)
       VALUES (?, 'nba', 'u', '2026-10-22T23:30:00Z', 'bos', 'nyk', 'Celtics', 'Knicks', 0.6, 'high', '2026-10-20T10:00:00Z')
       ON CONFLICT(game_key) DO NOTHING`,
    )
    .run(key);
const versiones = (key: string) => db.prepare('SELECT model_version, git_commit, data_version FROM bb_prediction_log WHERE game_key = ?').get(key) as Record<string, string | null>;

test('una predicción NUEVA queda estampada con sus versiones', () => {
  stampPredictionVersions('bb_prediction_log', 'game_key', 'nueva', 'basketball', alta('nueva'));
  assert.match(String(versiones('nueva').model_version), /^basketball-/);
  assert.ok(versiones('nueva').data_version);
});

test('una predicción que YA existía no recibe las versiones de hoy', () => {
  // Una fila antigua, anterior al versionado: sin versión.
  alta('antigua');
  assert.equal(versiones('antigua').model_version, null);
  // Otra pasada la vuelve a «registrar»: el INSERT no inserta (0 cambios) y no se estampa.
  stampPredictionVersions('bb_prediction_log', 'game_key', 'antigua', 'basketball', alta('antigua'));
  assert.equal(versiones('antigua').model_version, null, 'inventarle un origen sería peor que no tenerlo');
});

// TEST NEGATIVO: la versión se fija una vez.
test('la versión de una predicción no se puede cambiar después', () => {
  assert.throws(
    () => db.prepare("UPDATE bb_prediction_log SET model_version = 'basketball-otra' WHERE game_key = 'nueva'").run(),
    /no se reescribe/,
  );
});
