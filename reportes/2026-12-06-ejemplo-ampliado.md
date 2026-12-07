# Sports Predictor — reporte del 6 dic 2026

Informe de análisis deportivo generado por el agente de calidad. Las probabilidades son estimaciones del modelo de la app, no hechos ni garantías; este informe no recomienda apuestas, mercados ni importes.

## 1. Resumen general

| Dato | Valor |
| --- | --- |
| Generado | 2026-12-06 22:17 |
| Zona horaria | America/Vancouver (todas las horas del informe) |
| Período cubierto | dom 6 dic 22:17 a mar 8 dic 10:17 (36 h) |
| Deportes con eventos y modelo | Hockey (NHL): 4 eventos, Fútbol americano (NFL): 1 evento, Fútbol: 8 eventos |
| Deportes sin cobertura | Baloncesto, béisbol, tenis, MMA/UFC (motivos en la sección 2) |
| Eventos sin datos suficientes | 0 |
| Datos | base publicada 2026-12-06T14:37:49Z; detalle en la sección 4 |
| Registro | 13 predicciones guardadas antes del evento; 13 nuevas en 24 h |

## 2. Eventos por deporte

En cada tabla, los datos recientes son hechos de la base publicada; las columnas «Modelo» son estimaciones guardadas antes del evento. «Falta» lista lo que la app marca como DESCONOCIDO. «Reg.» es la línea del registro y su hora de guardado.

### Hockey (NHL)

Calendario: sportsdataverse (copia de la API de la NHL). Predicción: registro de la app, versión nhl-31197a0465e7.

| Hora | Partido | Modelo: gana (con prórroga y tanda) | Modelo: 60 min (L · E · V) | Modelo: goles esperados (V–L, total) | Datos recientes (V / L) | Falta | Reg. |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lun 7 dic 11:00 | Colorado Avalanche @ New York Islanders | L 36 % · V 64 % | no guardada con esta predicción | no guardada con esta predicción | puesto Elo 2 GF 4,1 GC 2,8 últ. 2026-12-05 / puesto Elo 22 GF 3 GC 2,9 últ. 2026-12-04 (hechos de esta corrida) | Portero titular; Lesiones y bajas; Partidos seguidos (según esta corrida) | n.º 1 · dom 6 dic 21:59 |
| lun 7 dic 17:00 | Columbus Blue Jackets @ Tampa Bay Lightning | L 67 % · V 33 % | no guardada con esta predicción | no guardada con esta predicción | puesto Elo 20 GF 2,5 GC 3,0 últ. 2026-12-05 / puesto Elo 4 GF 3,2 GC 3,0 últ. 2026-12-05 (hechos de esta corrida) | Portero titular; Lesiones y bajas; Partidos seguidos (según esta corrida) | n.º 2 · dom 6 dic 21:59 |
| lun 7 dic 17:00 | New Jersey Devils @ New York Rangers | L 50 % · V 50 % | no guardada con esta predicción | no guardada con esta predicción | puesto Elo 10 GF 3,9 GC 2,9 últ. 2026-12-05 / puesto Elo 18 GF 2,9 GC 2,8 últ. 2026-12-05 (hechos de esta corrida) | Portero titular; Lesiones y bajas; Partidos seguidos (según esta corrida) | n.º 3 · dom 6 dic 21:59 |
| lun 7 dic 19:00 | Washington Capitals @ Vancouver Canucks | L 33 % · V 67 % | no guardada con esta predicción | no guardada con esta predicción | puesto Elo 12 GF 3,7 GC 3,6 últ. 2026-12-05 / puesto Elo 32 GF 2,7 GC 4,4 últ. 2026-12-05 (hechos de esta corrida) | Portero titular; Lesiones y bajas; Partidos seguidos (según esta corrida) | n.º 4 · dom 6 dic 21:59 |

«Gana» incluye prórroga y tanda; «60 min» es el tiempo reglamentario, donde el empate es posible. El rango ±1σ es el que calcula la app para el favorito (ruido de los ratings y error histórico de calibración).

### Fútbol americano (NFL)

Calendario: nflverse. Predicción: registro de la app, versión nfl-95469693cbb8.

| Hora | Partido | Modelo: gana | Modelo: puntos esperados (V–L) | Modelo: diferencia y total | QB (V / L) | Datos recientes (V / L) | Falta | Reg. |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lun 7 dic 18:15 | Dallas Cowboys @ Seattle Seahawks | L 73 % · V 27 % | no guardada con esta predicción | no guardada con esta predicción | no guardado con esta predicción | puesto Elo 19 PF 30,8 PC 29,5 / puesto Elo 4 PF 22,5 PC 17,9 (hechos de esta corrida) | QB supuestos, no confirmados; Clima y viento; Lesiones (según esta corrida) | n.º 5 · dom 6 dic 21:59 |

Diferencia: puntos de ventaja esperados del local (negativo = gana el visitante). Los QB marcados «supuestos» no están confirmados; un cambio de QB puede mover mucho la estimación.

### Fútbol

Calendario: openfootball (solo fecha, sin hora), actualizado 2026-12-06T14:37:15.284Z. Predicción: cálculo de la app (POST /api/football/predict), versión football-731255f82476.

| Fecha (hora DESCONOCIDA) | Competición | Partido | Modelo: 1 · X · 2 | Modelo: goles esperados (V–L, total) | Datos recientes (V / L) | Cara a cara (L · E · V) | Falta | Reg. |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-08 | Championship | Bolton Wanderers FC @ Swansea City AFC | 1 55 % · X 22 % · 2 23 % | 1,22–1,96 (3,18) | puesto Elo 28 últ. 5 WLDLW / puesto Elo 14 últ. 5 WLDLL | sin datos | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 10 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Cardiff City FC @ West Bromwich Albion FC | 1 58 % · X 23 % · 2 19 % | 0,98–1,81 (2,78) | puesto Elo 43 últ. 5 LLLWD / puesto Elo 6 últ. 5 WWDWD | 4 · 5 · 1 en 10 | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 11 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Charlton Athletic FC @ Wrexham AFC | 1 53 % · X 26 % · 2 21 % | 0,92–1,55 (2,47) | puesto Elo 40 últ. 5 LWLWL / puesto Elo 16 últ. 5 WDWDW | 2 · 0 · 0 en 2 | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 13 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Middlesbrough FC @ West Ham United FC | 1 46 % · X 23 % · 2 31 % | 1,45–1,81 (3,25) | puesto Elo 5 últ. 5 LWWDL / puesto Elo 18 últ. 5 WLDLD | sin datos | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 12 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Norwich City FC @ Blackburn Rovers FC | 1 36 % · X 26 % · 2 38 % | 1,34–1,33 (2,67) | puesto Elo 13 últ. 5 DDWWW / puesto Elo 24 últ. 5 WWDWL | 2 · 4 · 4 en 10 | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 7 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Sheffield United FC @ Millwall FC | 1 37 % · X 28 % · 2 35 % | 1,21–1,27 (2,47) | puesto Elo 19 últ. 5 DDWLW / puesto Elo 25 últ. 5 LLLLL | 5 · 1 · 2 en 8 | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 8 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Watford FC @ Birmingham City FC | 1 55 % · X 25 % · 2 20 % | 0,89–1,60 (2,49) | puesto Elo 44 últ. 5 DLLDW / puesto Elo 8 últ. 5 LWLWW | 1 · 1 · 6 en 8 | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 6 · dom 6 dic 22:17 |
| 2026-12-08 | Championship | Wolverhampton Wanderers FC @ Queens Park Rangers FC | 1 32 % · X 26 % · 2 42 % | 1,43–1,25 (2,68) | puesto Elo 10 últ. 5 DWWDW / puesto Elo 20 últ. 5 DDWWD | sin datos | Hora de inicio: la fuente solo trae la fecha; Alineaciones y bajas: sin datos de plantilla en esta liga | n.º 9 · dom 6 dic 22:17 |

1 = local, X = empate, 2 = visitante. «Últ. 5»: los cinco últimos resultados en la base (W victoria, D empate, L derrota). «Cara a cara»: partidos entre ambos en la base. Fuera de la Premier League la app no conoce bajas ni alineaciones. No hay intervalo calculado para fútbol: «estimación no disponible».

### Eventos sin datos suficientes

Ninguno en el período: todos los eventos del calendario tienen predicción guardada.

### Deportes sin cobertura

| Deporte | Por qué no hay eventos | Qué haría falta |
| --- | --- | --- |
| Baloncesto (NBA, WNBA, NCAA) | La app toma los próximos partidos de ESPN o de The Odds API en vivo, que este agente no consulta. La base publicada solo trae resultados (NBA hasta 20261206). Próximos partidos en la API: 0. | Calendario de ESPN accesible desde la corrida, o la app en marcha con su registro. |
| Béisbol (MLB) | Temporada baja: no hay partidos hasta finales de marzo. Además, la base publicada solo llega al 20250928 (le falta la temporada 2026). | Resultados de la MLB Stats API de 2026 en la base publicada. |
| Tenis (ATP, WTA) | Los próximos partidos solo llegan con The Odds API. El histórico ATP está congelado desde 20260117 porque su fuente dejó de actualizarse. | Cuotas (que este agente no usa) y una fuente de histórico viva. |
| MMA / UFC | Las carteleras próximas solo llegan con The Odds API; último evento en la base: 2026-11-21. No hay un modelo validado de método ni de duración. | Cuotas (que este agente no usa). |

## 3. Evaluación histórica

### Predicciones reales (guardadas antes del evento)

Brier: error cuadrático de las probabilidades, en la misma escala que el backtest de la app (0 es perfecto; dar a todos los resultados la misma probabilidad da 0,250 con dos resultados y 0,333 con tres). Fútbol tiene tres resultados y los demás dos: sus cifras no se comparan entre sí. Diferencia negativa = el modelo mejora la referencia sencilla.

| Deporte | Tipo de predicción | Casos | Período | Acierto (IC 95 %) | Acierto esperado | Brier modelo / referencia | Diferencia (IC 95 %) | Log loss modelo / ref. | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NHL | ganador (con prórroga) | 0 | — | — | — | — | — | — | — |
| NFL | ganador | 0 | — | — | — | — | — | — | — |
| Fútbol | 1X2 | 0 | — | — | — | — | — | — | — |

Estimaciones numéricas (goles, puntos, diferencia): aún sin casos con resultado.

- NHL, referencia: el local gana el 54,2 % (3936 partidos, temporadas 2023–2025; total medio 6,19).
- NFL, referencia: el local gana el 54,2 % (815 partidos, temporadas 2023–2025; total medio 45,09; diferencia media del local 2,21).
- Fútbol, referencia: frecuencia de local, empate y visitante de cada liga en sus tres temporadas anteriores.
- NHL, tiempo reglamentario (60 min): estimación guardada pero no evaluable, porque la fuente de resultados no indica si el partido se decidió en prórroga.

Todavía no hay predicciones guardadas antes del evento que ya tengan resultado. La evaluación real empieza cuando se jueguen los eventos registrados; no se usan predicciones reconstruidas después.

### Referencia simulada (backtest de la app; no es rendimiento real)

| Deporte | Período del backtest | Calculado | Versión | Casos | Acierto | Brier modelo | Brier «gana el local» | Brier «al azar» | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hockey (NHL) | 2009-11-19 a 2025-06-18 | 2026-10-08 | nhl-46a885f71679 | 20214 | 57,8 % | 0,240 | 0,248 | 0,250 | 0,015 |
| Fútbol americano (NFL) | 2010-09-09 a 2024-02-11 | 2026-10-05 | nfl-01c4731bbc1a | 3781 | 64,3 % | 0,219 | 0,246 | 0,250 | 0,005 |
| Fútbol | 2019-10-26 a 2025-05-31 | 2026-10-05 | football-355e6732ee07 | 20824 | 49,4 % | 0,304 | 0,326 | 0,333 | 0,008 |
| Baloncesto | 1946-12-22 a 2026-06-14 | 2026-10-05 | basketball-5bff821da691 | 85562 | 68,3 % | 0,203 | 0,238 | 0,250 | 0,001 |
| Béisbol | 2019-06-03 a 2025-09-28 | 2026-10-05 | baseball-1e7d64aa4aa5 | 14428 | 57,3 % | 0,241 | 0,249 | 0,250 | 0,006 |
| Tenis | 2015-03-12 a 2026-01-17 | 2026-10-05 | tennis-849b50464243 | 22062 | 65,3 % | 0,213 | no aplica | 0,250 | 0,006 |
| MMA / UFC | 2005-10-07 a 2025-12-13 | 2026-10-08 | ufc-7f7694adae76 | 7799 | 59,5 % | 0,237 | no aplica | 0,250 | 0,005 |

El backtest reconstruye predicciones fuera de muestra con datos pasados: dice qué esperar, no lo que el modelo dijo antes de cada partido. Cada deporte tiene su propia escala: no se comparan entre sí.

## 4. Estado de los datos y faltantes

| Fuente | Actualizada (UTC) | Estado |
| --- | --- | --- |
| Base publicada (data-latest) | 2026-12-06T14:37:49Z | hace 15 h, SHA-256 verificado |
| NHL: resultados y calendario | 2026-12-06T14:41:26.143Z | resultados hasta 2026-12-05; 199 partidos en calendario |
| NFL: resultados y calendario | 2026-12-06T14:41:21.327Z | resultados hasta 2026-12-03; 20 partidos en calendario |
| Fútbol: resultados | 2026-12-06T14:37:41.034Z | último resultado por liga: Brasileirão 03/12, Bundesliga 29/11, 2. Bundesliga 29/11, Championship 29/11, Premier League 03/12, Eredivisie 29/11, LaLiga 02/12, LaLiga 2 30/11, Liga MX 04/12, Ligue 1 29/11, Ligue 2 23/11, MLS 03/12, Primeira Liga 30/11, Serie A 30/11, Serie B 30/11 |
| Cuotas (The Odds API) | — | no se consultan: 0 peticiones; no se muestran cuotas ni «valor» |
| Datos demo | — | desactivados (DEMO_FIXTURES=off) |
| Baloncesto / béisbol / tenis / UFC | — | sin eventos próximos accesibles: ver «Deportes sin cobertura» |

Errores y cobertura parcial: ninguno en esta corrida.
Descartadas por la regla «antes del inicio»: 0. Ya registradas antes (no se duplican): 13.

## 5. Incertidumbre y limitaciones

- Con menos de 30 casos por deporte los números son ruido; hasta 200 el intervalo sigue siendo amplio. IC del 95 %: Wilson para el acierto, bootstrap para Brier y MAE.
- Acertar al favorito no es rentabilidad, y una probabilidad alta no es certeza: un 70 % falla 3 de cada 10 veces si está bien calibrado.
- Las rachas no se usan: un cambio solo se señala si la diferencia entre periodos queda fuera del azar con muestra suficiente.
- Sin cuotas no hay comparación con el mercado salvo la línea publicada de nflverse en la NFL.
- Cobertura: NHL, NFL y las ligas de fútbol con calendario publicado (sin hora). Un evento fuera de la ventana de una corrida queda sin predicción; no se rellena después.

## 6. Cambios y posibles problemas

- NHL: aún no hay casos para comparar periodos (0 recientes y 0 anteriores; hacen falta 50 y 100).
- NFL: aún no hay casos para comparar periodos (0 recientes y 0 anteriores; hacen falta 50 y 100).
- Fútbol: aún no hay casos para comparar periodos (0 recientes y 0 anteriores; hacen falta 50 y 100).

## Fuentes y cálculos

| Cifra | De dónde sale |
| --- | --- |
| Probabilidades, goles, puntos, QB y rango ±1σ de NHL y NFL | Registro de predicciones de la app y su API en la misma corrida; rama main, commit c1f95b929449 |
| Probabilidades y goles esperados de fútbol | POST /api/football/predict de la app, versión football-731255f82476 |
| Datos recientes, resultados y calendarios | Base publicada data-latest (SHA-256 9817a48d6654), fuentes por deporte en la sección 4 |
| Acierto, Brier, log loss, ECE, MAE, IC | agente/informe.py sobre registro/predicciones.jsonl y registro/resultados.jsonl |
| Referencias sencillas | Frecuencias y medias de las tres temporadas anteriores, de la base publicada |
| Backtest | experiments/walkforward/<deporte>.json de la app (simulado) |

Registro verificable: rama `agente-calidad`, carpeta `registro/` (cadena SHA-256 íntegra, última huella b3efb63bbdd9). Cada fila de las tablas de eventos lleva su número de línea («Reg.»).
