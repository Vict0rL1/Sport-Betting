// El armazón (Fase 5): rutas reales, barra lateral desde 1024 px y barra inferior debajo, la
// píldora de estado una sola vez, y «Hoy / Cómo le fue al modelo» solo en los deportes y en
// Destacados. Cada pestaña sigue hablando solo con su trozo de la API.

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router';
import { SPORT_THEMES, type SportId } from './lib/theme';
import { AppMark, SportIcon } from './components/icons';
import Login from './components/auth/Login';
import AccountPanel from './components/auth/AccountPanel';
import { estadoAuth, EVENTO_AUTH, instalarDetector401, type EstadoAuth } from './lib/auth';
import { DEPORTES, PESTANAS, RUTA_AJUSTES, RUTA_DE_PESTANA, RUTA_PARTIDOS, pestanaDeRuta, recordarPestana, RUTA_GUARDADAS } from './rutas';
import StatusPill from './components/estado/StatusPill';
import MobileNav from './components/nav/MobileNav';
import NavPrincipal from './components/nav/Principal';
import NoEncontrada from './pages/NoEncontrada';
import Buscador from './components/busqueda/Buscador';
import Campana from './components/bandeja/Campana';
import Recorrido from './components/Recorrido';
import { SeguimientoProvider } from './components/seguimiento';
import { GuardadasProvider } from './components/guardadas';
import { ESCRITORIO, useMediaQuery } from './lib/useMediaQuery';
import ErrorBoundary from './components/ErrorBoundary';
import { registrarServiceWorker, ultimaRed, useEnLinea, useDesdeCache } from './lib/sinConexion';
import { cuandoOciosa, entornoDelNavegador, precargar } from './lib/precarga';
import { enlaceTocado, entornoDeVentana, volverA, type EnlaceTocado } from './lib/desplazamiento';
import { SkeletonList } from './components/ui/states';

// Cada pantalla en su propio trozo (Fase 5 / 7): la primera carga solo trae el armazón y la
// pestaña que se abre. Los de las pestañas se precargan después, con la app ociosa (K5, lote K).
const cargarTenis = () => import('./components/TennisDashboard');
const cargarBaloncesto = () => import('./components/basketball/BasketballDashboard');
const cargarFutbol = () => import('./components/football/FootballDashboard');
const cargarBeisbol = () => import('./components/baseball/BaseballDashboard');
const cargarNfl = () => import('./components/nfl/NflDashboard');
const cargarNhl = () => import('./components/nhl/NhlDashboard');
const cargarUfc = () => import('./components/ufc/UfcDashboard');
const cargarApuestas = () => import('./components/bets/BetsDashboard');
const cargarConfianza = () => import('./components/trust/SystemTrust');
const cargarDestacados = () => import('./components/picks/TopPicks');
const PESTANAS_PRECARGADAS = [() => import('./pages/Partidos'), cargarDestacados, cargarFutbol, cargarBaloncesto, cargarBeisbol, cargarNfl, cargarNhl, cargarUfc, cargarTenis, cargarApuestas, cargarConfianza];
const TennisDashboard = lazy(cargarTenis);
const BasketballDashboard = lazy(cargarBaloncesto);
const FootballDashboard = lazy(cargarFutbol);
const BaseballDashboard = lazy(cargarBeisbol);
const NflDashboard = lazy(cargarNfl);
const NhlDashboard = lazy(cargarNhl);
const UfcDashboard = lazy(cargarUfc);
const BetsDashboard = lazy(cargarApuestas);
const SystemTrust = lazy(cargarConfianza);
const Guardadas = lazy(() => import('./pages/Guardadas'));
const TopPicks = lazy(cargarDestacados);
const Diagnostico = lazy(() => import('./pages/Diagnostico'));
const Ajustes = lazy(() => import('./pages/Ajustes'));
const Glosario = lazy(() => import('./pages/Glosario'));
const Partido = lazy(() => import('./pages/Partido'));
const Equipo = lazy(() => import('./pages/Equipo'));
const Jugador = lazy(() => import('./pages/Jugador'));
const Luchador = lazy(() => import('./pages/Luchador'));
const Liga = lazy(() => import('./pages/Liga'));
const Muestras = lazy(() => import('./pages/Muestras'));
const Laboratorio = lazy(() => import('./pages/Laboratorio'));
const Bandeja = lazy(() => import('./pages/Bandeja'));
const Informes = lazy(() => import('./pages/Informes'));
const InformeDetalle = lazy(() => import('./pages/Informe'));
const Lineas = lazy(() => import('./pages/Lineas'));
const Archivo = lazy(() => import('./pages/Archivo'));
const cargarPartidos = () => import('./pages/Partidos');
const Partidos = lazy(cargarPartidos);
import { I18nProvider, idiomaGuardado, localeDe, useI18n, type Clave } from './i18n';
import { aplicarTema, temaGuardado, type Tema } from './lib/tema';
import { atajoPermitido } from './lib/dialogo';
import { formatearInstante } from './lib/zona';
import { EVENTO_AJUSTES } from './lib/ajustes';

/**
 * Ancho máximo del armazón: 80rem (1280px), con las listas de tarjetas a dos columnas en
 * pantallas anchas. Declarado una vez y usado por cabecera, columna y pie: tres literales son
 * tres ocasiones de que la cabecera deje de alinearse con el contenido.
 */
const SHELL_WIDTH = 'max-w-[80rem]';

interface AjustesUsuario {
  deportesOcultos: string[];
  tema: Tema;
  idioma: 'es' | 'en';
  recorridoVisto?: boolean;
}

export default function App() {
  return (
    <I18nProvider>
      <Armazon />
    </I18nProvider>
  );
}

function Armazon() {
  const { pathname, key } = useLocation();
  const tipoNavegacion = useNavigationType();
  const navigate = useNavigate();
  const { t, setIdioma } = useI18n();
  const pestana = pestanaDeRuta(pathname);
  // Una sola píldora, campana y buscador: los de la disposición que se ve (D12).
  const escritorio = useMediaQuery(ESCRITORIO);
  // La puerta: si el servidor pide contraseña y no hay sesión, se enseña la entrada y nada más.
  const [auth, setAuth] = useState<EstadoAuth | null>(null);
  // El estado de ahora para el aviso de 401, que se instala una vez.
  const authActual = useRef<EstadoAuth | null>(null);
  useEffect(() => {
    authActual.current = auth;
  }, [auth]);
  const [ajustes, setAjustes] = useState<AjustesUsuario | null>(null);
  useEffect(() => {
    instalarDetector401();
    let vivo = true;
    estadoAuth().then((a) => vivo && setAuth(a));
    // Un 401 solo cierra la puerta si la app tiene puerta, y solo una vez: devolver el mismo
    // estado no vuelve a lanzar los efectos (G10b, lote G: con un proxy que contestaba 401, cada
    // 401 creaba un estado nuevo, los efectos volvían a pedir y otro 401 cerraba el bucle). Si se
    // arrancó sin red, un 401 es que la red ha vuelto: se pregunta otra vez.
    const alPedir = () => {
      const a = authActual.current;
      if (a?.sinRed) void estadoAuth().then((b) => vivo && !b.sinRed && setAuth(b));
      else if (a && a.auth && a.dentro) setAuth({ ...a, dentro: false });
    };
    window.addEventListener(EVENTO_AUTH, alPedir);
    return () => {
      vivo = false;
      window.removeEventListener(EVENTO_AUTH, alPedir);
    };
  }, []);
  // Dentro (o sin puerta), con un valor que solo cambia cuando cambia de verdad: los efectos de
  // abajo dependen de él y no de la identidad del objeto (G10b).
  const dentro = auth != null && (!auth.auth || auth.dentro);
  const sinRed = !!auth?.sinRed;
  // El service worker, una vez dentro (G10): registrarlo pide /api/features, que necesita sesión.
  useEffect(() => {
    if (!dentro || sinRed) return;
    if (import.meta.env.PROD) void registrarServiceWorker();
  }, [dentro, sinRed]);
  // Las pestañas, precargadas con la app ociosa (K5, lote K): cambiar de deporte no espera a la
  // red, y sin ella un deporte que no se había abierto todavía se abre.
  useEffect(() => {
    if (!dentro || sinRed) return;
    return cuandoOciosa(() => precargar(PESTANAS_PRECARGADAS), entornoDelNavegador());
  }, [dentro, sinRed]);
  // Los ajustes de la persona (tema, idioma, deportes visibles) una vez dentro.
  useEffect(() => {
    if (!dentro) return;
    let vivo = true;
    fetch('/api/ajustes')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { ajustes: AjustesUsuario }) => {
        if (!vivo) return;
        setAjustes(j.ajustes);
        // El tema fijado en Ajustes manda; con «auto» en el servidor vale lo que este navegador recuerde.
        if (j.ajustes.tema !== 'auto' || temaGuardado() === 'auto') aplicarTema(j.ajustes.tema);
        if (idiomaGuardado() == null || j.ajustes.idioma !== 'es') setIdioma(j.ajustes.idioma);
      })
      .catch(() => vivo && setAjustes({ deportesOcultos: [], tema: 'auto', idioma: 'es', recorridoVisto: true }));
    return () => {
      vivo = false;
    };
  }, [dentro, setIdioma]);
  // Lo guardado en Ajustes se nota al momento (24-dic). El tema y el idioma ya los aplica esa página.
  useEffect(() => {
    const alGuardar = (e: Event) => setAjustes((e as CustomEvent<AjustesUsuario>).detail);
    window.addEventListener(EVENTO_AJUSTES, alGuardar);
    return () => window.removeEventListener(EVENTO_AJUSTES, alGuardar);
  }, []);
  const headerRef = useRef<HTMLElement>(null);

  // La altura de la barra superior, para que los encabezados pegajosos se coloquen debajo.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const publish = () => document.documentElement.style.setProperty('--header-h', `${Math.round(el.getBoundingClientRect().height)}px`);
    publish();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, [auth]);

  useEffect(() => {
    if (pestana) recordarPestana(pestana);
  }, [pestana]);

  // Una pantalla nueva empieza arriba (K10, lote K): sin esto se abría a la altura a la que se
  // había dejado la anterior (desde Confianza bajada, Tenis salía a media página). Solo al ir a
  // otra (PUSH). Una dirección que la página reescribe (la liga, un filtro) no mueve nada.
  useEffect(() => {
    if (tipoNavegacion === 'PUSH') window.scrollTo(0, 0);
  }, [pathname, tipoNavegacion]);

  // Y «atrás» vuelve a la altura a la que se dejó (L7, lote L). El navegador lo intentaba solo,
  // pero la lista aún no había cargado y se quedaba corto (dejada a 4.732 px, vuelta a 301): aquí
  // se guarda la altura de cada entrada del historial y se reintenta hasta que hay sitio. La
  // entrada es la del navegador en ese instante (`history.state.key`, la misma clave que React
  // Router da a cada una).
  //
  // Y con el enlace que se tocó para irse, lo que vuelve es ese enlace a su sitio en la pantalla
  // (N15): lo de encima puede tardar en llegar, y con solo la altura se veía otra sección mientras.
  // Se apunta antes de que el enlace navegue (en la captura), con la entrada que se deja. Un clic
  // que no es en un enlace (la barra de abajo) no lo borra: si la página no se ha movido desde
  // entonces, sigue diciendo dónde se estaba.
  //
  // Mientras se vuelve, lo que se desplaza la página es cosa de la vuelta, no de la persona, y no
  // se guarda como su altura: con lo de encima sin llegar, la vuelta la deja más arriba para
  // sostener el enlace, y quien se iba en esos segundos volvía la vez siguiente 1.000 px más abajo.
  const alturas = useRef(new Map<string, number>());
  const tocados = useRef(new Map<string, EnlaceTocado>());
  const volviendo = useRef<string | null>(null);
  useEffect(() => {
    const entrada = () => (window.history.state as { key?: string } | null)?.key ?? 'default';
    const guardar = () => {
      const k = entrada();
      if (k !== volviendo.current) alturas.current.set(k, window.scrollY);
    };
    const tocar = (e: MouseEvent) => {
      const t = enlaceTocado(e.target);
      if (t) tocados.current.set(entrada(), t);
    };
    window.addEventListener('scroll', guardar, { passive: true });
    window.addEventListener('click', tocar, true);
    return () => {
      window.removeEventListener('scroll', guardar);
      window.removeEventListener('click', tocar, true);
    };
  }, []);
  useEffect(() => {
    if (tipoNavegacion !== 'POP') return;
    const y = alturas.current.get(key);
    if (!y) return;
    // Solo si la página no se movió después de tocarlo: si no, ese enlace ya no dice dónde se estaba.
    const t = tocados.current.get(key);
    volviendo.current = key;
    const acabar = () => {
      if (volviendo.current === key) volviendo.current = null;
    };
    const parar = volverA(y, entornoDeVentana(), { ancla: t && Math.abs(t.y - y) < 2 ? t : undefined, alAcabar: acabar });
    return () => {
      parar();
      acabar();
    };
  }, [key, tipoNavegacion]);

  // Atajos (Fase 5.17): 1–9 y 0 (la décima) cambian de pestaña fuera de un campo de texto (tantas como pestañas).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ni en un campo ni con un diálogo abierto (D10): el 2 no cambia de pestaña por debajo.
      if (!atajoPermitido(e, document)) return;
      const n = e.key === '0' ? 10 : Number(e.key);
      if (n >= 1 && n <= PESTANAS.length) navigate(RUTA_DE_PESTANA[PESTANAS[n - 1]]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  // Mientras se comprueba la sesión, la forma de la app y no una página en blanco (auditoría de la fase D,
  // hallazgo 9: con el servidor lento, 2,5 s sin nada). Sin datos ni enlaces: aún no se sabe si hay
  // que pedir la contraseña.
  if (auth === null) {
    return (
      <div className="min-h-screen bg-(--surface-page)" aria-busy="true">
        <div className={`mx-auto ${SHELL_WIDTH} flex items-center gap-2.5 px-4 py-2.5`}>
          <AppMark size={30} className="shrink-0" />
          <span className="text-[16px] font-semibold leading-tight text-(--ink-strong)">{t('app.nombre')}</span>
        </div>
        <div className={`mx-auto ${SHELL_WIDTH} px-4 pt-5`}>
          <SkeletonList />
        </div>
      </div>
    );
  }
  if (auth.auth && !auth.dentro) {
    return <Login totp={auth.totp} onEntrar={() => void estadoAuth().then(setAuth)} />;
  }
  const alSalir = () => setAuth((a) => (a ? { ...a, dentro: false } : a));
  const ocultos = ajustes?.deportesOcultos ?? [];

  return (
    // Dentro de la puerta (G10): la lista de seguidos pide /api/watchlist, que necesita sesión; antes
    // se pedía también en la pantalla de entrada y dejaba un 401 en consola.
    <SeguimientoProvider>
    <GuardadasProvider>
    <div className="min-h-screen lg:flex">
      {/* La barra lateral desde 1024 px; debajo, la barra inferior (MobileNav). */}
      <aside className="hidden shrink-0 border-r border-(--line) bg-(--surface-rail) lg:block lg:w-[15rem]">
        {/* overflow-y-auto (G7): con «Cuenta» abierta y varias sesiones, el contenido pasa de la altura
            de la pantalla, y una barra fija sin desplazamiento dejaba «Salir» fuera para siempre. */}
        <div className="sticky top-0 flex h-screen flex-col overflow-y-auto overscroll-contain pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)]">
          <div className="flex items-center gap-2.5 px-4 pb-3 pt-5">
            <AppMark size={34} className="shrink-0" />
            <div className="min-w-0">
              <h1 className="text-[16px] font-semibold leading-tight text-(--ink-strong)">{t('app.nombre')}</h1>
              <p className="text-[12px] leading-snug text-(--ink-muted)">{t('app.lema')}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
            {escritorio && (
              <>
                <StatusPill />
                <Buscador />
                <Campana />
              </>
            )}
          </div>
          <NavPrincipal pathname={pathname} />
          <p className="mt-4 px-5 pb-1 text-[12px] font-medium uppercase tracking-wide text-(--ink-muted)">{t('nav.analisis')}</p>
          <SportNav pestana={pestana} ocultos={ocultos} vertical soloDeportes />
          <div className="mt-auto px-2 pb-3">
            <EnlacesSecundarios pathname={pathname} />
            {auth.auth && auth.sesiones && <AccountPanel usuario={auth.usuario} onSalir={alSalir} />}
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* La cabecera del móvil: marca y píldora. Las pestañas van en la barra inferior. */}
        <header ref={headerRef} className="sticky top-0 z-40 border-b border-(--line) bg-(--surface-page)/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl lg:hidden">
          <div className={`mx-auto ${SHELL_WIDTH} flex items-center justify-between gap-3 px-4 py-2.5 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]`}>
            <div className="flex min-w-0 items-center gap-2.5">
              <AppMark size={30} className="shrink-0" />
              <h1 className="text-[16px] font-semibold leading-tight text-(--ink-strong)">{t('app.nombre')}</h1>
            </div>
            {!escritorio && (
              <span className="flex items-center gap-2">
                <Buscador />
                <Campana />
                <StatusPill compacto />
              </span>
            )}
          </div>
          {pestana != null && DEPORTES.includes(pestana) && <SportNav pestana={pestana} ocultos={ocultos} soloDeportes />}
        </header>

        {/* min-h: el pie empieza fuera de la pantalla, así que no salta cuando llega la página
            (cada pantalla se carga aparte). Medido con Lighthouse: era el mayor desplazamiento. */}
        <main className={`mx-auto ${SHELL_WIDTH} min-h-[100svh] px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-5 lg:pb-16`}>
          <BannerSinConexion />
          <ErrorBoundary clave={pathname}>
          {/* La forma de lo que viene, no la palabra (K5, lote K): lo mismo que enseña cada pantalla
              mientras llegan sus datos, así que no hay un salto de «Cargando…» a tarjetas. */}
          <Suspense fallback={<SkeletonList />}>
          <Routes>
            <Route path="/" element={<Navigate to={RUTA_PARTIDOS} replace />} />
            <Route path="/partidos" element={<Partidos />} />
            <Route path="/destacados" element={<TopPicks />} />
            <Route path="/futbol/:league?" element={<FootballDashboard />} />
            <Route path="/baloncesto/:league?" element={<BasketballDashboard />} />
            <Route path="/beisbol/:league?" element={<BaseballDashboard />} />
            <Route path="/nfl/:league?" element={<NflDashboard />} />
            <Route path="/nhl" element={<NhlDashboard />} />
            <Route path="/ufc" element={<UfcDashboard />} />
            <Route path="/tenis/:league?" element={<TennisDashboard />} />
            <Route path="/apuestas" element={<BetsDashboard />} />
            <Route path="/apuestas/laboratorio" element={<Laboratorio />} />
            <Route path="/apuestas/lineas" element={<Lineas />} />
            <Route path="/confianza/archivo" element={<Archivo />} />
            <Route path="/bandeja" element={<Bandeja />} />
            <Route path="/informes" element={<Informes />} />
            <Route path="/informes/:id" element={<InformeDetalle />} />
            <Route path="/confianza" element={<SystemTrust />} />
            <Route path={RUTA_GUARDADAS} element={<Guardadas />} />
            <Route path="/confianza/diagnostico" element={<Diagnostico />} />
            <Route path="/ajustes" element={<Ajustes />} />
            <Route path="/glosario" element={<Glosario />} />
            <Route path="/partido/:sport/:id" element={<Partido />} />
            <Route path="/equipo/:sport/:league/:id" element={<Equipo />} />
            <Route path="/jugador/:tour/:id" element={<Jugador />} />
            <Route path="/luchador/:id" element={<Luchador />} />
            <Route path="/liga/:sport/:league" element={<Liga />} />
            <Route path="/_muestras" element={<Muestras />} />
            <Route path="*" element={<NoEncontrada />} />
          </Routes>
          </Suspense>
          </ErrorBoundary>
        </main>

        <footer className={`mx-auto ${SHELL_WIDTH} px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-[max(2.5rem,env(safe-area-inset-bottom))]`}>
          {auth.auth && auth.sesiones && (
            <div className="mb-3 rounded-xl border border-(--line) lg:hidden">
              <AccountPanel usuario={auth.usuario} onSalir={alSalir} compacto />
            </div>
          )}
          <div className="border-t border-(--line) pt-4 text-[13px] leading-relaxed text-(--ink-muted)">
            <p>{t('app.pie')}</p>
            <p className="mt-2 lg:hidden">
              <EnlacesSecundarios pathname={pathname} enLinea />
            </p>
          </div>
        </footer>
      </div>
      <MobileNav ocultos={ocultos} />
      <Recorrido vistoEnServidor={ajustes ? (ajustes.recorridoVisto ?? false) : null} onVisto={() => void fetch('/api/ajustes', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recorridoVisto: true }) }).catch(() => undefined)} />
    </div>
    </GuardadasProvider>
    </SeguimientoProvider>
  );
}

/** «Sin conexión: datos de HH:MM» (Fase 5.26). */
function BannerSinConexion() {
  const enLinea = useEnLinea();
  const desdeCache = useDesdeCache();
  const { t, idioma } = useI18n();
  if (enLinea && !desdeCache) return null;
  const u = ultimaRed();
  const hora = u ? formatearInstante(u, localeDe(idioma), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  return (
    <p role="status" aria-live="polite" data-testid="sin-conexion" className="mb-4 rounded-lg border border-[#c98500]/50 px-3 py-2 text-[13px] text-(--ink-body)">
      {t('sinConexion', { hora })}
    </p>
  );
}

/** Ajustes, Diagnóstico y Glosario: fuera de las pestañas, siempre a mano. */
function EnlacesSecundarios({ pathname, enLinea = false }: { pathname: string; enLinea?: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const enlaces: [string, string][] = [
    ['/destacados', t('nav.destacados')],
    ['/informes', t('nav.informes')],
    ['/bandeja', t('nav.bandeja')],
    [RUTA_AJUSTES, t('nav.ajustes')],
    ['/confianza/diagnostico', t('nav.diagnostico')],
    ['/glosario', t('nav.glosario')],
  ];
  return (
    <span className={enLinea ? 'flex flex-wrap gap-x-3 gap-y-2' : 'flex flex-col gap-0.5'}>
      {enlaces.map(([ruta, etiqueta]) => (
        <button
          key={ruta}
          onClick={() => navigate(ruta)}
          aria-current={pathname === ruta ? 'page' : undefined}
          className={enLinea ? `toque underline-offset-2 [--toque-y:4px] hover:underline ${pathname === ruta ? 'text-(--ink-body)' : ''}` : `rounded-lg px-3 py-1.5 text-left text-[13px] ${pathname === ruta ? 'bg-(--raised) text-(--ink-strong)' : 'text-(--ink-muted) hover:bg-(--raised) hover:text-(--ink-body)'}`}
        >
          {etiqueta}
        </button>
      ))}
    </span>
  );
}

/**
 * La lista de pestañas, vertical (barra lateral) u horizontal (solo los deportes, en la
 * cabecera del móvil cuando ya se está en un deporte). Una sola lista: los mismos deportes,
 * el mismo orden, el mismo acento marcando la activa, los mismos roles.
 * Con flechas se recorre (Fase 5.24): roving tabindex.
 */
function SportNav({ pestana, ocultos, vertical = false, soloDeportes = false }: { pestana: SportId | null; ocultos: string[]; vertical?: boolean; soloDeportes?: boolean }) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const lista = (soloDeportes ? DEPORTES : PESTANAS).filter((id) => !ocultos.includes(id));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [pestana]);
  const etiqueta = (id: SportId) => (id === 'picks' ? t('nav.destacados') : id === 'bets' ? t('nav.apuestas') : id === 'trust' ? t('nav.confianza') : t(`deporte.${id}` as Clave));
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const sig = vertical ? 'ArrowDown' : 'ArrowRight';
    const ant = vertical ? 'ArrowUp' : 'ArrowLeft';
    let j = i;
    if (e.key === sig) j = (i + 1) % lista.length;
    else if (e.key === ant) j = (i - 1 + lista.length) % lista.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = lista.length - 1;
    else return;
    e.preventDefault();
    refs.current[j]?.focus();
    navigate(RUTA_DE_PESTANA[lista[j]]);
  };
  return (
    <nav role="tablist" aria-label={t('nav.deportes')} aria-orientation={vertical ? 'vertical' : 'horizontal'} className={vertical ? 'flex flex-col gap-0.5 px-2' : `mx-auto ${SHELL_WIDTH} -mb-px flex gap-0.5 desliza-x overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}>
      {lista.map((id, i) => {
        const s = SPORT_THEMES[id];
        const active = pestana === id;
        const ref = (el: HTMLButtonElement | null) => {
          refs.current[i] = el;
          if (active) activeRef.current = el;
        };
        if (vertical) {
          return (
            <button key={id} ref={ref} role="tab" aria-selected={active} tabIndex={active || (pestana == null && i === 0) ? 0 : -1} onKeyDown={(e) => onKey(e, i)} onClick={() => navigate(RUTA_DE_PESTANA[id])} className={`relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[15px] font-medium transition ${active ? 'bg-(--raised-2) text-(--ink-strong)' : 'text-(--ink-soft) hover:bg-(--raised) hover:text-(--ink-body)'}`}>
              <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-full transition" style={{ backgroundColor: active ? s.accent : 'transparent' }} />
              <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-lg transition" style={{ color: active ? s.accent : 'currentColor', backgroundColor: active ? s.accentSoft : 'transparent' }}>
                <SportIcon sport={id} size={18} />
              </span>
              <span className="min-w-0">{etiqueta(id)}</span>
            </button>
          );
        }
        return (
          <button key={id} ref={ref} role="tab" aria-selected={active} tabIndex={active ? 0 : -1} onKeyDown={(e) => onKey(e, i)} onClick={() => navigate(RUTA_DE_PESTANA[id])} className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg px-3 py-2 text-[13px] font-medium transition ${active ? 'text-(--ink-strong)' : 'text-(--ink-muted) hover:text-(--ink-body)'}`}>
            <span className="inline-flex" aria-hidden style={{ color: active ? s.accent : 'currentColor' }}>
              <SportIcon sport={id} size={16} />
            </span>
            {etiqueta(id)}
            <span aria-hidden className="absolute inset-x-1 -bottom-px h-0.5 rounded-full transition" style={{ backgroundColor: active ? s.accent : 'transparent' }} />
          </button>
        );
      })}
    </nav>
  );
}
