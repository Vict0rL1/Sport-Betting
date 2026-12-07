// Calendario de fútbol de los próximos 7 días según ESPN, para agente/calendario.py.
// Se ejecuta en el navegador integrado con una pestaña abierta en https://site.api.espn.com/ (misma
// origen, así que fetch funciona). Devuelve [número de partidos, SHA-256 del texto, hora de consulta,
// texto]. El texto se copia tal cual a un archivo y calendario.py comprueba que el SHA-256 coincide.
// Solo lee el calendario: no envía nada a ningún sitio.
const LIGAS = ['eng.1', 'eng.2', 'esp.1', 'esp.2', 'ger.1', 'ger.2', 'ita.1', 'ita.2', 'fra.1', 'fra.2', 'ned.1', 'por.1',
               'usa.1', 'mex.1', 'bra.1', 'arg.1', 'uefa.champions', 'uefa.europa', 'uefa.europa.conf'];
const ahora = new Date();
const desde = new Date(ahora.getTime()).toISOString().slice(0, 16) + 'Z';
const hasta = new Date(ahora.getTime() + 7 * 864e5).toISOString().slice(0, 16) + 'Z';
const fechas = [...Array(9).keys()].map(i => new Date(ahora.getTime() + (i - 1) * 864e5).toISOString().slice(0, 10).replaceAll('-', ''));
const out = {}; const fallos = [];
await Promise.all(LIGAS.flatMap(l => fechas.map(async f => {
  try {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${l}/scoreboard?dates=${f}`);
    if (!r.ok) { fallos.push(`${l} ${f}: HTTP ${r.status}`); return; }
    const d = await r.json();
    for (const e of d.events || []) {
      const c = e.competitions[0];
      const h = c.competitors.find(x => x.homeAway === 'home'), a = c.competitors.find(x => x.homeAway === 'away');
      out[e.id] = [e.id, l, e.date, h.team.displayName, a.team.displayName, c.neutralSite ? 'N' : '-', (e.status && e.status.type && e.status.type.name) || 'STATUS_UNKNOWN'].join('|');
    }
  } catch (x) { fallos.push(`${l} ${f}: ${x.message}`); }
})));
const lineas = Object.values(out).filter(s => { const t = s.split('|')[2]; return t >= desde && t <= hasta; })
  .sort((x, y) => x.split('|')[2].localeCompare(y.split('|')[2]) || x.localeCompare(y));
const texto = lineas.join('\n') + '\n';
const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto))))
  .map(b => b.toString(16).padStart(2, '0')).join('');
[lineas.length, sha, ahora.toISOString().slice(0, 19) + 'Z', desde, hasta, fallos.length ? fallos.slice(0, 5) : 'sin fallos', texto]
