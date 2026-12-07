#!/usr/bin/env python3
"""Pide a la app (arrancada por ejecutar.sh en 127.0.0.1) todo lo que el reporte necesita.

Solo habla con el servidor local: ninguna petición sale a internet desde aquí, y el servidor corre
sin ODDS_API_KEY, así que tampoco gasta cupo de The Odds API. Guarda cada respuesta en --salida.

Fútbol: la app solo lista partidos próximos cuando hay cuotas. Sin ellas, el calendario viene de
la base publicada (tabla remaining_fixtures, fuente openfootball, solo con FECHA) y para cada
partido se usa el cálculo de la propia app: POST /api/football/predict. Solo partidos cuyo día
aún no ha empezado (00:00 UTC del día del partido, con 2 h de margen), para que la predicción
quede guardada antes del evento.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import json
import os
import sqlite3
import urllib.error
import urllib.request

UTC = dt.timezone.utc
HOOPR = "https://raw.githubusercontent.com/sportsdataverse/hoopR-nba-data/main/nba/schedules/nba_schedule_master.csv"


def pedir(base: str, ruta: str, cuerpo: dict | None = None, espera: int = 120):
    datos = None if cuerpo is None else json.dumps(cuerpo).encode()
    req = urllib.request.Request(base + ruta, data=datos, method="POST" if cuerpo is not None else "GET",
                                 headers={"content-type": "application/json"} if cuerpo is not None else {})
    with urllib.request.urlopen(req, timeout=espera) as r:
        return json.loads(r.read().decode("utf-8"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--puerto", required=True)
    ap.add_argument("--historia", required=True)
    ap.add_argument("--salida", required=True)
    ap.add_argument("--horas", type=float, default=36)
    a = ap.parse_args()
    base = f"http://127.0.0.1:{a.puerto}"
    os.makedirs(a.salida, exist_ok=True)
    fijo = os.environ.get("AGENTE_AHORA")
    ahora = dt.datetime.fromisoformat(fijo.replace("Z", "+00:00")) if fijo else dt.datetime.now(UTC)
    errores = []

    def guardar(nombre: str, ruta: str):
        try:
            d = pedir(base, ruta)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as e:
            errores.append({"ruta": ruta, "error": str(e)[:200]})
            return
        with open(os.path.join(a.salida, nombre + ".json"), "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)

    for nombre, ruta in [
        ("api_meta", "/api/meta"), ("api_versions", "/api/versions"),
        ("api_nhl_meta", "/api/nhl/meta"), ("api_nfl_meta", "/api/nfl/meta"),
        ("api_football_meta", "/api/football/meta"), ("api_basketball_meta", "/api/basketball/meta"),
        ("api_baseball_meta", "/api/baseball/meta"), ("api_ufc_meta", "/api/ufc/meta"),
        ("api_nhl_games_upcoming", "/api/nhl/games/upcoming"), ("api_nfl_games_upcoming", "/api/nfl/games/upcoming"),
        ("api_basketball_games_upcoming", "/api/basketball/games/upcoming"),
        ("api_baseball_games_upcoming", "/api/baseball/games/upcoming"),
        ("api_ufc_fights_upcoming", "/api/ufc/fights/upcoming"),
        ("api_tennis_atp_upcoming", "/api/matches/upcoming?tour=atp"),
        ("api_tennis_wta_upcoming", "/api/matches/upcoming?tour=wta"),
    ]:
        guardar(nombre, ruta)

    # Fútbol: calendario de la base publicada + cálculo de la app, partido por partido.
    h = sqlite3.connect(f"file:{a.historia}?mode=ro", uri=True)
    limite = ahora + dt.timedelta(hours=a.horas)
    filas = h.execute(
        "SELECT league, season, fixture_date, home_id, away_id, neutral, source, updated_at FROM remaining_fixtures "
        "WHERE sport = 'football' AND fixture_date BETWEEN ? AND ? ORDER BY fixture_date, league, home_id",
        (ahora.strftime("%Y%m%d"), limite.strftime("%Y%m%d")),
    ).fetchall()
    futbol = []
    for liga, temporada, fecha, local, visitante, neutral, fuente, actualizado in filas:
        dia = dt.datetime.strptime(fecha, "%Y%m%d").replace(tzinfo=UTC)
        item = {"liga": liga, "temporada": temporada, "fecha": f"{fecha[:4]}-{fecha[4:6]}-{fecha[6:]}", "local": local,
                "visitante": visitante, "neutral": bool(neutral), "fuente_calendario": fuente,
                "calendario_actualizado": actualizado}
        if ahora + dt.timedelta(hours=2) >= dia:
            item["omitido"] = "su día ya empezó: no se puede garantizar que la predicción sea anterior al partido"
        else:
            try:
                item["prediccion"] = pedir(base, "/api/football/predict",
                                           {"league": liga, "home": local, "away": visitante, "neutral": bool(neutral)})
                item["pedida_utc"] = dt.datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            except urllib.error.HTTPError as e:
                item["omitido"] = f"la app no pudo calcularlo (HTTP {e.code})"
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                item["omitido"] = f"sin respuesta de la app: {str(e)[:120]}"
        futbol.append(item)
    with open(os.path.join(a.salida, "futbol_predicciones.json"), "w", encoding="utf-8") as f:
        json.dump(futbol, f, ensure_ascii=False)

    # NBA: la app toma el calendario de ESPN en vivo (no accesible aquí). Su espejo público en GitHub,
    # hoopR (el mismo CSV que la app ya usa para los resultados), trae también los partidos programados
    # con su hora. Para cada uno en la ventana, el cálculo de la propia app: POST /api/basketball/predict.
    nba = []
    try:
        req = urllib.request.Request(HOOPR, headers={"user-agent": "agente-calidad"})
        with urllib.request.urlopen(req, timeout=180) as r:
            texto = r.read().decode("utf-8")
        equipos = {abr: tid for tid, abr in h.execute("SELECT id, abbreviation FROM bb_teams WHERE league = 'nba'")}
        for fila in csv.DictReader(io.StringIO(texto)):
            if fila.get("status_type_state") != "pre":
                continue
            ini = dt.datetime.fromisoformat(fila["date"].replace("Z", "+00:00"))
            if not (ahora + dt.timedelta(minutes=5) < ini <= limite):
                continue
            item = {"id_espn": fila["id"], "inicio": ini.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "local": equipos.get(fila["home_abbreviation"]), "visitante": equipos.get(fila["away_abbreviation"]),
                    "local_nombre": fila["home_display_name"], "visitante_nombre": fila["away_display_name"],
                    "neutral": fila.get("neutral_site") == "true", "fuente_calendario": "hoopR (copia del calendario de ESPN en GitHub)"}
            if not item["local"] or not item["visitante"]:
                item["omitido"] = "equipo que la app no reconoce"
            else:
                try:
                    item["prediccion"] = pedir(base, "/api/basketball/predict", {"league": "nba", "home": item["local"],
                                                                                 "away": item["visitante"], "neutral": item["neutral"]})
                    item["pedida_utc"] = dt.datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
                except urllib.error.HTTPError as e:
                    item["omitido"] = f"la app no pudo calcularlo (HTTP {e.code})"
                except (urllib.error.URLError, TimeoutError, OSError) as e:
                    item["omitido"] = f"sin respuesta de la app: {str(e)[:120]}"
            nba.append(item)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, KeyError) as e:
        errores.append({"ruta": "calendario NBA (hoopR en GitHub)", "error": str(e)[:200]})
    with open(os.path.join(a.salida, "nba_predicciones.json"), "w", encoding="utf-8") as f:
        json.dump(nba, f, ensure_ascii=False)
    with open(os.path.join(a.salida, "errores_consulta.json"), "w", encoding="utf-8") as f:
        json.dump(errores, f, ensure_ascii=False)
    print(f"consultas listas: fútbol {len(futbol)} y NBA {len(nba)} partidos en la ventana; errores {len(errores)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
