#!/usr/bin/env python3
"""Pide a la app (arrancada por ejecutar.sh en 127.0.0.1) todo lo que el reporte necesita.

Solo habla con el servidor local: ninguna petición sale a internet desde aquí, y el servidor corre
sin ODDS_API_KEY, así que tampoco gasta cupo de The Odds API. Guarda cada respuesta en --salida.

Fútbol: la app solo lista partidos próximos cuando hay cuotas. Sin ellas, el calendario sale de
agente/calendario_futbol.json: partidos con día y hora exactos leídos del calendario de ESPN (desde
el navegador, porque esta máquina no llega a ESPN) y copiados con verificación SHA-256. Cada nombre
se traduce al id de equipo de la app (solo equipos con partidos esta temporada) y se pide el cálculo
de la propia app: POST /api/football/predict. Competiciones sin modelo en la app (Champions, Europa
y Conference League) se listan sin cálculo. Más allá de lo que cubre ese calendario se usa el de la
base publicada (openfootball), que solo trae la fecha nominal de la jornada: esos partidos quedan
marcados como fecha aproximada y nunca se registran como predicción oficial.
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
import unicodedata
import urllib.request

UTC = dt.timezone.utc
# Liga de ESPN → liga de la app. Las que no están aquí no tienen modelo en la app.
LIGA_ESPN = {"eng.1": "epl", "eng.2": "championship", "esp.1": "laliga", "esp.2": "laliga2", "ger.1": "bundesliga",
             "ger.2": "bundesliga2", "ita.1": "seriea", "ita.2": "serieb", "fra.1": "ligue1", "fra.2": "ligue2",
             "ned.1": "eredivisie", "por.1": "primeira", "usa.1": "mls", "mex.1": "ligamx", "bra.1": "brasileirao",
             "arg.1": "argentina"}
SIN_MODELO = {"uefa.champions": "Champions League", "uefa.europa": "Europa League", "uefa.europa.conf": "Conference League"}
# Nombres de ESPN que no coinciden con los de la app (revisados a mano contra la tabla fb_teams).
ALIAS = {("bundesliga", "FC Cologne"): "1-koln", ("bundesliga2", "Energie Cottbus"): "cottbus",
         ("bundesliga2", "Hertha Berlin"): "hertha", ("bundesliga2", "TSV Eintracht Braunschweig"): "eintracht-braunschweig",
         ("eredivisie", "Ajax Amsterdam"): "ajax", ("laliga", "Deportivo"): "deportivo-la-coruna",
         ("laliga", "Rayo Vallecano"): "rayo-vallecano-de-madrid", ("laliga", "Racing Santander"): "real-racing-club-de-santander", ("laliga2", "RC Celta Fortuna"): "celta-b",
         ("laliga2", "Real Sociedad II"): "real-sociedad-b", ("ligue2", "Stade Laval"): "stade-lavallois",
         ("primeira", "C.D. Nacional"): "nacional", ("primeira", "Sporting CP"): "sporting-clube-de-portugal",
         ("seriea", "Internazionale"): "internazionale-milano", ("serieb", "Hellas Verona"): "verona"}
RUIDO = {"fc", "cf", "afc", "sc", "ac", "as", "ssc", "us", "cd", "ud", "rc", "rcd", "sv", "vfl", "vfb", "tsg", "fk", "sk",
         "the", "club", "de", "calcio", "1", "04", "1846", "07", "05", "93", "96", "98", "aj", "ogc", "rb", "fco", "sd",
         "ca", "cp", "balompie", "aveyron", "foot"}


def normal(nombre: str) -> str:
    t = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode().lower()
    t = "".join(c if c.isalnum() else " " for c in t)
    return " ".join(w for w in t.split() if w not in RUIDO)


def indice_equipos(h: sqlite3.Connection) -> dict:
    """Por liga: nombre normalizado → id, solo con equipos que jugaron en la temporada en curso de esa liga."""
    activos = {}
    for liga, temporada in h.execute("SELECT league, MAX(season) FROM fb_matches GROUP BY league"):
        activos[liga] = {x for fila in h.execute("SELECT home_id, away_id FROM fb_matches WHERE league = ? AND season = ?",
                                                (liga, temporada)) for x in fila}
    idx: dict = {}
    for tid, liga, nombre in h.execute("SELECT id, league, name FROM fb_teams"):
        if tid in activos.get(liga, ()):
            for k in {normal(nombre), normal(tid.replace("-", " "))}:
                if k:
                    idx.setdefault(liga, {})[k] = tid
    for liga, alias, tid in h.execute("SELECT league, alias, team_id FROM fb_team_aliases"):
        k = normal(alias)
        if k and tid in activos.get(liga, ()):
            idx.setdefault(liga, {}).setdefault(k, tid)
    return {"idx": idx, "activos": activos}


def id_equipo(eq: dict, liga: str, nombre: str):
    tid = ALIAS.get((liga, nombre)) or eq["idx"].get(liga, {}).get(normal(nombre))
    return tid if tid in eq["activos"].get(liga, ()) else None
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
    ap.add_argument("--horas-pagina", type=float, default=168)
    ap.add_argument("--calendario", default="")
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

    # Fútbol: calendario investigado (ESPN, hora exacta) + cálculo de la app, partido por partido.
    h = sqlite3.connect(f"file:{a.historia}?mode=ro", uri=True)
    limite = ahora + dt.timedelta(hours=max(a.horas, a.horas_pagina))
    margen_previo = dt.timedelta(hours=2)
    eq = indice_equipos(h)
    futbol = []

    def predecir_futbol(item: dict):
        try:
            item["prediccion"] = pedir(base, "/api/football/predict", {"league": item["liga"], "home": item["local"],
                                                                      "away": item["visitante"], "neutral": item["neutral"]})
            item["pedida_utc"] = dt.datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        except urllib.error.HTTPError as e:
            item["omitido"] = f"la app no pudo calcularlo (HTTP {e.code})"
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            item["omitido"] = f"sin respuesta de la app: {str(e)[:120]}"

    cal = None
    if a.calendario and os.path.exists(a.calendario):
        try:
            with open(a.calendario, encoding="utf-8") as f:
                cal = json.load(f)
        except (OSError, json.JSONDecodeError) as e:
            errores.append({"ruta": "calendario de fútbol", "error": str(e)[:200]})
    cubierto_hasta = None
    if cal:
        cubierto_hasta = dt.datetime.fromisoformat(cal["hasta"].replace("Z", "+00:00"))
        fuente = cal.get("fuente", "ESPN")  # la hora de consulta va aparte, en calendario_actualizado
        for p in cal.get("partidos", []):
            ini = dt.datetime.fromisoformat(p["inicio_utc"].replace("Z", "+00:00"))
            if not (ahora + margen_previo < ini <= limite):
                continue
            item = {"origen": "calendario", "id_espn": p["id_espn"], "liga_espn": p["liga_espn"],
                    "inicio": ini.strftime("%Y-%m-%dT%H:%M:%SZ"), "fecha": ini.strftime("%Y-%m-%d"),
                    "local_nombre": p["local"], "visitante_nombre": p["visitante"], "neutral": bool(p.get("neutral")),
                    "estado_espn": p.get("estado"),
                    "fuente_calendario": fuente, "calendario_actualizado": cal.get("consultado_utc")}
            liga = LIGA_ESPN.get(p["liga_espn"])
            if not liga:
                item["sin_modelo"] = SIN_MODELO.get(p["liga_espn"], p["liga_espn"])
                futbol.append(item)
                continue
            item["liga"] = liga
            item["local"], item["visitante"] = id_equipo(eq, liga, p["local"]), id_equipo(eq, liga, p["visitante"])
            if not item["local"] or not item["visitante"]:
                nombres = [n for n, t in ((p["local"], item["local"]), (p["visitante"], item["visitante"])) if not t]
                item["omitido"] = "equipo que la app no reconoce: " + ", ".join(nombres)
            else:
                predecir_futbol(item)
            futbol.append(item)
    # Más allá del calendario investigado: el de la base publicada, con fecha nominal de jornada (aproximada).
    filas = h.execute(
        "SELECT league, season, fixture_date, home_id, away_id, neutral, source, updated_at FROM remaining_fixtures "
        "WHERE sport = 'football' AND fixture_date BETWEEN ? AND ? ORDER BY fixture_date, league, home_id",
        (ahora.strftime("%Y%m%d"), limite.strftime("%Y%m%d")),
    ).fetchall()
    for liga, temporada, fecha, local, visitante, neutral, fuente, actualizado in filas:
        dia = dt.datetime.strptime(fecha, "%Y%m%d").replace(tzinfo=UTC)
        if cubierto_hasta and dia < cubierto_hasta + dt.timedelta(days=3):
            continue  # el calendario investigado manda en su período (y la jornada nominal puede caer unos días después)
        item = {"origen": "openfootball", "aprox": True, "liga": liga, "temporada": temporada,
                "fecha": f"{fecha[:4]}-{fecha[4:6]}-{fecha[6:]}", "local": local, "visitante": visitante,
                "neutral": bool(neutral), "fuente_calendario": f"{fuente} (fecha nominal de la jornada)",
                "calendario_actualizado": actualizado}
        if ahora + margen_previo >= dia:
            item["omitido"] = "su fecha nominal ya llegó"
        else:
            predecir_futbol(item)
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
                    "abr_local": fila.get("home_abbreviation"), "abr_visitante": fila.get("away_abbreviation"),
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
    print(f"consultas listas: fútbol {len(futbol)} ({sum(1 for x in futbol if x.get('prediccion'))} con cálculo) y NBA "
          f"{len(nba)} partidos en {a.horas_pagina:.0f} h; errores {len(errores)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
