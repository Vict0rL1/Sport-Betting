# Agente de calidad de Sports Predictor

Esta rama es independiente del código de la app (no comparte historia con `main`). Guarda el
registro verificable de las predicciones y los reportes diarios de calidad. **No recomienda
apuestas, no calcula importes y no toca ninguna cuenta de apuestas.**

## Qué hace cada corrida (`agente/ejecutar.sh`)

1. Baja la app (rama `main`) y la base publicada `data-latest`, y comprueba su SHA-256. Consulta una
   vez la API pública de GitHub para saber cómo fue el flujo «Datos» de la app (última ejecución,
   última correcta, fallidas): la página lo usa para distinguir un retraso de un fallo.
2. Arranca el servidor de la app solo en la máquina de la corrida, **sin `ODDS_API_KEY`** (0
   peticiones a The Odds API), sin ingesta propia de resultados (`RESULTS_REFRESH_HOURS=0`: todo se
   calcula con la base publicada que se verificó) y en su propio grupo de procesos, que se mata entero
   al terminar; sin datos demo y sin canales de notificación (`agente/consultar.py`
   solo habla con ese servidor local). NHL y NFL: la app calcula y registra sus predicciones como
   siempre. Fútbol: el calendario publicado (openfootball, solo fecha) y el cálculo de la propia app,
   `POST /api/football/predict`, partido por partido, antes de que empiece el día del partido.
3. `agente/informe.py` guarda en `registro/predicciones.jsonl` las predicciones de las próximas
   36 h que la app registró **antes del inicio**, con fecha, versión del modelo, de la
   configuración, de la calibración y de los datos, la hora en que la app actualizó los datos de ese
   deporte (`datos_actualizados_utc`, desde el 7 dic) y el commit de la app. Cada línea lleva la
   huella SHA-256 de la anterior: si alguien cambia o borra una línea vieja, el siguiente reporte
   lo avisa.
4. Anota los resultados reales en `registro/resultados.jsonl`, evalúa por deporte y tipo de
   predicción (acierto, Brier en la escala del backtest de la app, log loss, calibración y error
   medio de goles, puntos y diferencias, contra referencias sencillas de las tres temporadas
   anteriores) y escribe `reportes/AAAA-MM-DD.md`, con una tabla de eventos por deporte.
5. Sube los cambios a esta rama. Solo añade; nunca usa `--force`.

Cada corrida, buena o fallida, deja una línea en `registro/ejecuciones.jsonl`.

## Avisos sin duplicados

- Un resumen por día (hora de Vancouver): `estado.json` guarda la fecha del último enviado. Una corrida sin nada nuevo no escribe reporte ni notifica; un aviso nuevo va en su propio archivo (`AAAA-MM-DD-aviso-HHMM.md`).
- Un aviso solo se notifica la primera vez que aparece. Si sigue activo no se repite; cuando se
  resuelve, el reporte lo dice una vez.
- Avisos posibles: fallo de un paso, base publicada vieja (más de 36 h), partidos sin
  predicción, resultados que no llegan (más de 48 h), registro modificado, datos demo y un cambio
  de rendimiento fuera del azar (con al menos 50 casos recientes y 100 anteriores).

## Datos reales, simulados y demo

- **Real:** predicciones guardadas antes del partido y resultados de la base publicada.
- **Simulado:** el backtest de la app (`experiments/walkforward`), solo como referencia y en su
  propia tabla.
- **Demo:** nunca se usa. Si la app respondiera con datos demo, no se guarda nada y se avisa.

## Probarlo a mano

```bash
SIN_PUSH=1 bash agente/ejecutar.sh   # no sube nada
AGENTE_SIN_REGISTRO=1 SIN_PUSH=1 bash agente/ejecutar.sh   # tampoco añade nada al registro: lo que tocaría guardar sale como previa
cat salida/resumen.json
```

## Página: estado, procedencia y avisos

- **Estado del encuentro** solo si una fuente lo confirma: «Finalizado» con resultado en la base de la
  app; aplazado, cancelado… según ESPN. Antes de la hora, «Programado»; después, sin confirmación,
  «Estado por confirmar». La **disponibilidad del resultado** va aparte, con la fecha de los datos.
- **Procedencia** de cada predicción: guardada antes del inicio (registro), previa calculada en el
  reporte y no guardada, o posterior al inicio (no se presenta como pronóstico). Nunca se reconstruye
  una predicción después del partido.
- **Uso:** «Ir al próximo horario» en el día de hoy (hora de Vancouver, sin ocultar nada); un «!» en cada
  encuentro afectado por un aviso, que se abre con clic, toque o teclado; enlaces desde «Detalles» hasta
  los encuentros afectados aunque no estén cargados; búsqueda sin tildes ni mayúsculas, también por la
  abreviatura de la app; «Mostrar 40 más» al final de la lista. Vista, deporte y orden se recuerdan en el
  navegador (no la fecha). «Resultados por llegar» es información (con la programación real del flujo
  «Datos»); «Actualización atrasada» (más de 36 h) es advertencia.
- **Resultado corregido por la fuente:** se añade una línea de corrección en `registro/resultados.jsonl`
  (la original no se toca), se avisa una vez y la evaluación usa la última. La ficha muestra «Resultado
  final» aparte de la «Proyección previa» guardada, con su fecha; sin predicción previa verificable, no se
  evalúa.
- **Fallo de una corrida:** no se genera página nueva; sigue publicada la instantánea anterior y la
  notificación lo dice. La evaluación solo usa predicciones calculadas y guardadas antes del inicio.
- **Avisos** con causa: «Historial incompleto» (la actualización de la app no trajo partidos ya
  jugados; la causa en la fuente queda pendiente de investigación), «Actualización pendiente»
  (jugados después de la última actualización), «Proyección no guardada» (filas del primer formato
  del registro), «Fuente no disponible» (sin modelo) y «Actualización de datos fallida» (flujo de
  GitHub). Cada uno dice a quién afecta, qué falta, la última actualización, la consecuencia y cómo
  regenerar la página (no hay botón: es un archivo estático).

## Límites conocidos

- Cubre NHL, NFL, NBA (calendario de hoopR en GitHub, el mismo espejo de ESPN que la app usa para los
  resultados, y `POST /api/basketball/predict`) y las ligas de fútbol con calendario publicado (sin
  hora de inicio). Béisbol, tenis, UFC, NCAA y WNBA no tienen eventos próximos accesibles sin ESPN, MLB
  o The Odds API en vivo; el reporte lo dice en «Deportes sin cobertura».
- Calendario de fútbol: `agente/calendario_futbol.json`, con día y hora exactos de ESPN para 7 días
  (ligas con modelo y Champions/Europa/Conference, que la app no modela). Esta máquina no llega a ESPN:
  se lee en el navegador integrado con `agente/espn_calendario.js` y se guarda con `agente/calendario.py`,
  que solo lo acepta si el SHA-256 del texto copiado coincide con el del navegador. Los nombres de ESPN
  se traducen a ids de la app (solo equipos de esta temporada; alias revisados a mano en `consultar.py`).
  Sin calendario vigente, el fútbol sale con la fecha nominal de openfootball (la jornada entera en un
  día): se muestra como previa con «fecha aproximada» y nunca se registra, porque el partido real
  puede jugarse antes y la predicción quedaría guardada después del evento.
- Ventanas: se REGISTRA lo que empieza en las próximas 36 h (antes del inicio, append-only, evaluado);
  la página muestra además PREVIAS hasta 7 días (cálculo de esa corrida, marcado «Previa», no se
  guarda ni se evalúa).
- La página «Panorama deportivo» (`salida/partidos.html`, plantilla `agente/pagina.html`) se vuelve a
  publicar en cada corrida. Agrupa por fecha y competición, filtra por deporte, fecha y estado, y en
  cada ficha muestra solo lo que el modelo guardó antes del encuentro:
  - probabilidades (con empate solo en fútbol) y «Resultado con mayor probabilidad según el modelo»;
    si los dos primeros están a menos de 1 punto, no nombra ninguno;
  - la media de cada equipo va bajo su nombre, con su unidad y un decimal como la da la app («Goles
    esperados: 1,4», «Goles esperados a 60 min» en la NHL, «Puntos esperados: 113,1» en NBA y NFL), y en el
    centro solo «vs»: dos medias no son un marcador y no se redondean para que lo parezcan. El marcador
    exacto más probable de la distribución del modelo va aparte, con su probabilidad;
  - con resultado confirmado, el centro muestra «Resultado final» y el marcador real (y la corrección de la
    fuente, si la hubo); las medias guardadas antes del inicio siguen bajo cada equipo marcadas «Previa»;
  - total y diferencia esperados, calculados por la app con los valores sin redondear; rangos ±1σ solo en
    la NBA (sigma guardada por la app). La banda de incertidumbre de la app ya no sale en la ficha: va en
    el detalle con el resultado al que corresponde y cómo la calcula la app (no es un intervalo validado);
  - sin líneas de apuesta (más/menos de, ambos marcan) ni recomendaciones;
  - ausencias distintas: «Proyección de puntos/goles no disponible» (hay probabilidades), «Probabilidades no
    disponibles», «Marcador exacto: no disponible», «Sin datos del modelo» y «Sin estimación del modelo»
    (competición sin modelo). El detalle da la causa cuando se conoce (formato anterior del registro,
    encuentro fuera de la lista de 24 próximos partidos de la app, sin modelo); nunca se rellenan valores;
  - clasificación por lo claro que lo ve el modelo (diferencia entre los dos resultados más probables:
    ≥ 30 pp favorito claro, 10–29 ventaja moderada, < 10 parejo) y filtro por competición. Es
    descriptivo: no compara con cuotas ni recomienda apuestas;
  - tres órdenes, con ayuda «?» junto al selector: «Por hora» (inicial; orden cronológico de cada fecha con
    la competición en cada ficha), «Por competición y hora» y «Por probabilidad» (porcentaje del resultado
    más probable; no es comparable entre deportes ni indica fiabilidad);
  - avisos de datos por tipo, con un «!» discreto en cada encuentro afectado: «Historial incompleto» (la
    última actualización de datos de la app no trajo partidos ya jugados según su calendario),
    «Actualización pendiente» (partidos jugados después de esa actualización), «Fuente no disponible» (sin
    modelo) y «Proyección no guardada». Sin calendario con el que comprobarlo no se afirma que falten datos;
  - vista «Detallada» (fichas) o «Compacta» (una fila por encuentro con hora, equipos, estimación
    etiquetada, probabilidades y estado; en móvil pasa a bloques). Mismos datos y filtros en las dos;
  - carga por páginas (40 fichas o 80 filas) sobre la lista completa ya ordenada: «Mostrar más» añade
    los siguientes sin repetir ni saltar ninguno, y el resumen distingue total, coincidencias y
    cargados. Plegar un día o una competición no cambia los totales;
  - «Ver análisis y fuentes» en cuatro apartados: datos utilizados y fecha, estimaciones disponibles,
    limitaciones, y fuente y versión del modelo. Solo muestra lo que existe en los datos.
- NHL a 60 minutos: se guarda, pero no se evalúa (la fuente no dice si hubo prórroga).
- Si no hay corrida en un día, esos partidos quedan sin predicción; no se rellenan después.
