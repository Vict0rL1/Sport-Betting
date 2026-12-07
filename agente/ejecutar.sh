#!/usr/bin/env bash
# Una corrida del agente de calidad de Sports Predictor.
#
#   bash agente/ejecutar.sh            # corrida normal (la usa la tarea programada)
#   SIN_PUSH=1 bash agente/ejecutar.sh # igual, sin subir nada a GitHub (pruebas)
#   AGENTE_SIN_REGISTRO=1 SIN_PUSH=1 bash agente/ejecutar.sh # además, sin añadir nada al registro (lo que tocaría guardar sale como previa)
#
# Qué hace, en orden:
#   1. Baja la app (rama de config.json) y la base publicada (data-latest), y comprueba su SHA-256.
#   2. Arranca el servidor de la app SOLO en este equipo, sin cuotas (ODDS_API_KEY vacía: 0 peticiones
#      a The Odds API), sin datos demo, sin canales de notificación, y le pide los próximos partidos.
#      La app registra sus predicciones en su propio libro mayor; aquí solo se leen.
#   3. informe.py guarda en registro/ las predicciones nuevas (antes del inicio, con versión del modelo),
#      anota resultados reales, evalúa y escribe reportes/AAAA-MM-DD.md + salida/resumen.json.
#   4. Sube registro/, reportes/ y estado.json a la rama agente-calidad (solo añade; nunca reescribe).
# Si un paso falla, el fallo queda en registro/ejecuciones.jsonl y en el reporte.
set -uo pipefail

AQUI=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(dirname "$AQUI")
CFG="$AQUI/config.json"
cfg() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$CFG" "$1"; }

TRAB=${TRAB:-$(mktemp -d)}
mkdir -p "$TRAB/api" "$TRAB/data" "$RAIZ/salida"
INICIO=$(date -u +%Y-%m-%dT%H:%M:%SZ)
FALLO_PASO=""
FALLO_DETALLE=""
SERVIDOR_PID=""

registrar_fallo() { # paso, detalle
  if [ -z "$FALLO_PASO" ]; then FALLO_PASO="$1"; FALLO_DETALLE="$2"; fi
  echo "FALLO en '$1': $2" >&2
}
# El servidor corre en su propio grupo de procesos (setsid): al parar se mata el grupo entero (npx, tsx, node y esbuild).
# Antes solo se mataba el primero y el servidor seguía vivo, escribiendo en la copia de trabajo de la base.
parar_servidor() {
  if [ -n "$SERVIDOR_PID" ]; then
    kill -- "-$SERVIDOR_PID" 2>/dev/null || kill "$SERVIDOR_PID" 2>/dev/null
    wait "$SERVIDOR_PID" 2>/dev/null; SERVIDOR_PID=""
  fi
}
trap parar_servidor EXIT

REPO=$(cfg repo); RAMA=$(cfg rama_app); RELEASE=$(cfg release_datos)

# 1a. La app
echo "[1/4] Bajando la app ($RAMA)…"
if ! git clone -q --depth 1 -b "$RAMA" "$REPO" "$TRAB/app" 2>"$TRAB/clone.err"; then
  registrar_fallo "bajar_app" "$(tail -c 300 "$TRAB/clone.err")"
fi

# 1b. La base publicada, con su SHA-256
if [ -z "$FALLO_PASO" ]; then
  echo "[1/4] Bajando la base publicada…"
  if curl -fsSL -m 120 -o "$TRAB/history.db.gz" "$RELEASE/history.db.gz" \
     && curl -fsSL -m 30 -o "$TRAB/history.db.gz.sha256" "$RELEASE/history.db.gz.sha256"; then
    ESPERADO=$(cut -d' ' -f1 "$TRAB/history.db.gz.sha256")
    OBTENIDO=$(sha256sum "$TRAB/history.db.gz" | cut -d' ' -f1)
    echo "$OBTENIDO" > "$TRAB/sha256"
    if [ "$ESPERADO" != "$OBTENIDO" ]; then
      registrar_fallo "verificar_base" "SHA-256 no coincide (esperado $ESPERADO, obtenido $OBTENIDO)"
    else
      gunzip -c "$TRAB/history.db.gz" > "$TRAB/data/history.db" || registrar_fallo "descomprimir_base" "gunzip falló"
    fi
  else
    registrar_fallo "bajar_base" "no se pudo descargar $RELEASE/history.db.gz"
  fi
fi

# 1c. Cómo fue el flujo «Datos» de la app en GitHub (una sola consulta a la API pública, sin clave).
#     Sirve para distinguir en la página un retraso o un fallo de la actualización. Si no responde, se sigue sin él.
if [ -z "$FALLO_PASO" ]; then
  RUTA_REPO=${REPO#https://github.com/}
  curl -fsS -m 20 -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$RUTA_REPO/actions/workflows/data.yml/runs?per_page=10" \
    -o "$TRAB/github_datos.json" 2>/dev/null || rm -f "$TRAB/github_datos.json"
fi

# 2. El servidor de la app, aislado: entorno vacío salvo lo imprescindible.
if [ -z "$FALLO_PASO" ]; then
  echo "[2/4] Instalando dependencias…"
  if ! (cd "$TRAB/app" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --ignore-scripts --no-audit --no-fund >"$TRAB/npm.log" 2>&1); then
    registrar_fallo "instalar_app" "$(tail -c 300 "$TRAB/npm.log")"
  fi
fi
if [ -z "$FALLO_PASO" ]; then
  echo "[2/4] Arrancando el servidor (sin cuotas, sin demo, sin notificaciones)…"
  PUERTO=$(( 7400 + RANDOM % 500 ))
  # RESULTS_REFRESH_HOURS=0: la app no ingiere resultados por su cuenta durante la corrida (su primera pasada es a los
  # 5 minutos). Así todo se calcula con la base publicada que se verificó arriba, y la fecha de los datos es la suya.
  SETSID=$(command -v setsid || true)
  (cd "$TRAB/app/server" && exec ${SETSID:+"$SETSID"} env -i PATH="$PATH" HOME="$HOME" \
      DATA_DIR="$TRAB/data" DB_LAYOUT=split DEMO_FIXTURES=off APP_AUTH=off ODDS_API_KEY= \
      RESULTS_REFRESH_HOURS=0 BACKUP_HOURS=0 \
      HOST=127.0.0.1 PORT="$PUERTO" LOG_LEVEL=warn NODE_ENV=development \
      NODE_OPTIONS="--experimental-sqlite --disable-warning=ExperimentalWarning" \
      npx tsx src/index.ts >"$TRAB/servidor.log" 2>&1) &
  SERVIDOR_PID=$!
  LISTO=""
  for _ in $(seq 1 60); do
    sleep 2
    if curl -fs -m 3 "http://127.0.0.1:$PUERTO/health" >/dev/null 2>&1; then LISTO=1; break; fi
    kill -0 "$SERVIDOR_PID" 2>/dev/null || break
  done
  if [ -z "$LISTO" ]; then
    registrar_fallo "arrancar_servidor" "$(tail -c 400 "$TRAB/servidor.log")"
  else
    if ! python3 "$AQUI/consultar.py" --puerto "$PUERTO" --historia "$TRAB/data/history.db" --salida "$TRAB/api" \
         --horas "$(cfg ventana_captura_horas)" --horas-pagina "$(cfg horizonte_pagina_horas)" \
         --calendario "$AQUI/calendario_futbol.json" 2>"$TRAB/consulta.err"; then
      registrar_fallo "consultar_app" "$(tail -c 300 "$TRAB/consulta.err")"
    fi
  fi
  parar_servidor
fi

# 3. Registro, evaluación y reporte (corre también si hubo fallo: lo anota).
echo "[3/4] Registrando y evaluando…"
python3 "$AQUI/informe.py" --raiz "$RAIZ" --trab "$TRAB" --inicio "$INICIO" \
  --fallo-paso "$FALLO_PASO" --fallo-detalle "$FALLO_DETALLE"
RC=$?
if [ $RC -ne 0 ]; then
  echo "informe.py terminó con error $RC" >&2
  # Último recurso: deja constancia aunque el informe no se pudiera escribir.
  printf '{"inicio":"%s","estado":"error","paso":"informe","detalle":"informe.py salió con %s"}\n' "$INICIO" "$RC" >> "$RAIZ/registro/ejecuciones.jsonl"
  printf '{"fecha":null,"enviar_resumen":false,"actualizar_documento":false,"alertas_nuevas":["El informe no se pudo generar (error %s). Revisa registro/ejecuciones.jsonl."],"notificacion":"Sports Predictor: el reporte de hoy falló al generarse. Lo reintento en la próxima corrida."}\n' "$RC" > "$RAIZ/salida/resumen.json"
fi

# 4. Subir (solo añade archivos; nunca --force).
if [ -z "${SIN_PUSH:-}" ]; then
  echo "[4/4] Guardando en la rama agente-calidad…"
  cd "$RAIZ"
  git add registro reportes estado.json agente/calendario_futbol.json >/dev/null 2>&1
  if ! git diff --cached --quiet; then
    git -c user.name="Agente de calidad" -c user.email="agente-calidad@users.noreply.github.com" \
      commit -q -m "Corrida $INICIO" || true
    if ! git push -q origin HEAD:agente-calidad 2>"$TRAB/push.err"; then
      sleep 5
      git pull -q --rebase origin agente-calidad 2>>"$TRAB/push.err" && git push -q origin HEAD:agente-calidad 2>>"$TRAB/push.err" \
        || { echo "PUSH FALLÓ: $(tail -c 300 "$TRAB/push.err")" >&2; python3 - "$RAIZ/salida/resumen.json" <<'EOF'
import json, sys
p = sys.argv[1]
r = json.load(open(p))
r.setdefault("alertas_nuevas", []).append("No se pudo guardar la corrida en GitHub (push falló); el registro de hoy no quedó archivado.")
r["push_fallo"] = True
json.dump(r, open(p, "w"), ensure_ascii=False, indent=1)
EOF
      }
    fi
  fi
fi
echo "Listo. Resumen en salida/resumen.json"
exit 0
