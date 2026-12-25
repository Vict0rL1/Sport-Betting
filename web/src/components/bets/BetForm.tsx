import { Sugerencia } from './ExtrasApuesta';
import { useEffect, useMemo, useState } from 'react';
import {
  BetRequestError,
  createBet,
  deporteDe,
  fetchBetCandidates,
  mercadoDe,
  patchBet,
  type Bet,
  type BetCandidate,
  type BetInput,
  type FieldError,
  MONEDAS, type EstimacionEnlazada } from '../../lib/bets';
import { HOME_COLOR, PROFIT_TEXT } from '../../lib/theme';
import { Payout, ModeTab, Field, inputClass, selectClass, todayLocal } from './BetFormPartes';
import { conNodos, existeClave, localeDe, useI18n, type Clave } from '../../i18n';
import { num as numF, porCiento } from '../../lib/formato';
import { formatearInstante, horaLocalDe, instanteDeHoraLocal, leerZona } from '../../lib/zona';
import { loQueVale, type Origen, type Probabilidades } from '../../lib/origenApuesta';

const MARKETS = ['moneyline', 'spread', 'total', 'btts', 'score', 'other'];
/** Los campos con su error debajo; `sport` solo tiene el suyo al escribir a mano o editar. */
const CON_CAMPO = ['event', 'market', 'selection', 'odds', 'stake', 'placed_on', 'commence_time', 'notes', 'tags', 'currency'];
const SPORTS = ['football', 'basketball', 'baseball', 'nfl', 'nhl', 'ufc', 'tennis', 'other'];

/**
 * Log a bet, or edit one.
 *
 * TWO WAYS IN, and the difference matters. Picking an upcoming match captures the
 * model's and the market's probability at that moment, which is what later lets the
 * tab answer "did agreeing with the model help?". Typing it by hand always works
 * but cannot join that comparison — so the form says which mode you are in rather
 * than leaving the missing column unexplained.
 *
 * The stake and the odds are always typed. They come off a betting slip, not from
 * us, and pre-filling a price the book may not have offered would put a number in
 * the profit column that nobody agreed to.
 */
const CLAVE_MONEDA = 'predictor.moneda';
function monedaRecordada(): string {
  try {
    const m = localStorage.getItem(CLAVE_MONEDA);
    if (m && (MONEDAS as readonly string[]).includes(m)) return m;
  } catch {
    // Sin almacenamiento: EUR.
  }
  return 'EUR';
}
function recordarMoneda(m: string): void {
  try {
    localStorage.setItem(CLAVE_MONEDA, m);
  } catch {
    // No poder recordarla no impide guardar la apuesta.
  }
}

export default function BetForm({
  editing,
  cashout = false,
  borrador,
  onDone,
  onCancel,
}: {
  editing?: Bet | null;
  /** Se edita para apuntar un cashout: pide lo que devolvieron. */
  cashout?: boolean;
  /** Un borrador que llega de «Mi selección» (Fase 5.15). */
  borrador?: Record<string, unknown> | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const b = (k: string): string => (borrador && borrador[k] != null ? String(borrador[k]) : '');
  const { t, idioma } = useI18n();
  const [candidates, setCandidates] = useState<BetCandidate[] | null>(null);
  const [pickedKey, setPickedKey] = useState<string>('');
  const [manual, setManual] = useState(!!editing || !!borrador);
  const [tags, setTags] = useState((editing?.tags ?? []).join(', '));

  const [form, setForm] = useState({
    sport: editing?.sport ?? (b('sport') || 'nfl'),
    league: editing?.league ?? b('league'),
    event: editing?.event ?? b('event'),
    market: editing?.market ?? (b('market') || 'moneyline'),
    selection: editing?.selection ?? b('selection'),
    odds: editing ? String(editing.odds) : b('odds'),
    stake: editing ? String(editing.stake) : '',
    placed_on: editing?.placed_on ?? (b('placed_on') || todayLocal()),
    // La hora del partido en la zona elegida (propuesta 7 del 30-nov); vacía = no se sabe.
    commence_time: horaLocalDe(editing?.commence_time ?? (b('commence_time') || null)),
    notes: editing?.notes ?? b('notes'),
    // La moneda de la apuesta (D8): la de la apuesta que se edita (vacía si es antigua y no la
    // tiene), o la última que se usó en este navegador, o EUR.
    currency: editing ? (editing.currency ?? '') : monedaRecordada(),
  });
  // De dónde salió lo que hay escrito, para no guardarlo con otro partido u otra selección (lib/origenApuesta).
  const [origen, setOrigen] = useState<Origen | null>(() =>
    editing
      ? { sport: editing.sport, event: editing.event, matchKey: editing.match_key ?? null, horaDeLaLista: null }
      : borrador
        ? { sport: b('sport') || 'nfl', event: b('event'), matchKey: b('match_key') || null, horaDeLaLista: null }
        : null,
  );
  const [probs, setProbs] = useState<Probabilidades | null>(() =>
    editing || borrador
      ? {
          model: editing?.model_prob ?? (borrador && typeof borrador.model_prob === 'number' ? borrador.model_prob : null),
          market: editing?.market_prob ?? null,
          selection: editing?.selection ?? b('selection'),
          mercado: editing?.market ?? (b('market') || 'moneyline'),
        }
      : null,
  );
  const [horaEscrita, setHoraEscrita] = useState(false);
  // Lo que devolvieron: solo un cashout lo pide, porque no sale de la cuota.
  const conRetorno = cashout || editing?.status === 'cashout';
  const [retorno, setRetorno] = useState(editing?.payout != null ? String(editing.payout) : '');
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [busy, setBusy] = useState(false);
  // E5: la estimación con la que se hace la apuesta (desde la ficha, «Apuntar una apuesta con esta
  // estimación»). Se puede quitar; sin ella la apuesta queda explícitamente sin enlazar.
  const [enlace, setEnlace] = useState<{ id: number; estimacion: EstimacionEnlazada | null } | null>(() => {
    if (editing?.snapshotId != null) return { id: editing.snapshotId, estimacion: editing.estimacion ?? null };
    const id = borrador && typeof borrador.snapshot_id === 'number' ? borrador.snapshot_id : null;
    return id == null ? null : { id, estimacion: (borrador?.estimacion as EstimacionEnlazada | undefined) ?? null };
  });

  useEffect(() => {
    if (editing) return;
    let alive = true;
    fetchBetCandidates()
      .then((c) => alive && setCandidates(c))
      .catch(() => alive && setCandidates([]));
    return () => {
      alive = false;
    };
  }, [editing]);

  const picked = useMemo(
    () => candidates?.find((c) => c.matchKey === pickedKey) ?? null,
    [candidates, pickedKey],
  );

  const vale = loQueVale(origen, probs, form, horaEscrita);
  const enlaceVigente = vale.vale ? enlace : null;

  // G2: el error en el idioma de la pantalla por su código; si el código no se conoce, el texto del servidor.
  const textoDe = (e: FieldError) => {
    const clave = `apiError.${e.code}` as Clave;
    return e.code && existeClave(clave) ? t(clave, e.params ?? {}) : e.message;
  };
  const errorFor = (field: string) => {
    const e = errors.find((x) => x.field === field);
    return e && textoDe(e);
  };
  // Los que no tienen campo a la vista (la estimación enlazada, la probabilidad…) van junto al botón
  // (24-dic): el servidor rechazaba la apuesta y nada en la pantalla decía por qué.
  const sinCampo = errors.filter((e) => !(CON_CAMPO.includes(e.field) || (e.field === 'sport' && (manual || editing)) || (e.field === 'payout' && conRetorno)));

  const submit = async () => {
    setBusy(true);
    setErrors([]);
    const input: BetInput = {
      sport: form.sport,
      league: vale.vale ? form.league || null : null, // sin campo a la vista: la de otro partido no se vería
      event: form.event,
      market: form.market,
      selection: form.selection,
      // Sent as typed. The server parses the comma decimal a Spanish keyboard
      // produces, so "1,85" is accepted rather than silently becoming NaN here.
      odds: form.odds as unknown as number,
      stake: form.stake as unknown as number,
      placed_on: form.placed_on,
      notes: form.notes || null,
      model_prob: vale.model,
      market_prob: vale.market,
      match_key: vale.matchKey,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      currency: form.currency || null,
      snapshot_id: enlaceVigente?.id ?? null,
      // Escrita a mano manda; si no, la del partido elegido de la lista; si no, ninguna.
      commence_time: vale.hora ? instanteDeHoraLocal(vale.hora) : vale.horaDeLaLista,
      ...(conRetorno ? { status: 'cashout' as const, payout: retorno.trim() === '' ? null : (retorno as unknown as number) } : {}),
    };
    if (vale.hora && !input.commence_time) {
      setErrors([{ field: 'commence_time', message: t('form.horaPartidoInvalida') }]);
      // Sin esto el botón se quedaba en «Guardando…» y no se podía reenviar (ui-tester, 1-dic).
      setBusy(false);
      return;
    }
    // Al editar, la hora solo viaja si se cambió: rehecha desde el minuto local perdería los segundos y,
    // en el cambio de hora de otoño, podría caer en la otra 02:30 (revisión de data-guardian).
    if (editing && vale.hora === horaLocalDe(editing.commence_time ?? null)) delete input.commence_time;
    if (form.currency) recordarMoneda(form.currency);
    try {
      if (editing) await patchBet(editing.id, input);
      else await createBet(input);
      onDone();
    } catch (e) {
      if (e instanceof BetRequestError) setErrors(e.errors);
      else setErrors([{ field: '_', message: t('form.errorGuardar') }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-(--line) bg-(--surface-card) p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[16px] font-semibold text-(--ink-strong)">
          {editing ? t('form.editar') : t('form.registrar')}
        </h3>
        <button onClick={onCancel} className="text-[14px] text-(--ink-soft) hover:text-(--ink-strong)">
          {t('comun.cancelar')}
        </button>
      </div>

      {/* E5: con qué estimación se hace la apuesta, tal como se guardó. */}
      {enlaceVigente && (
        <p className="mb-3 flex flex-wrap items-baseline gap-x-2 rounded-lg bg-(--raised) px-3 py-2 text-[13px] text-(--ink-body)">
          <span>
            {enlaceVigente.estimacion
              ? t('form.enlazada', { cuando: formatearInstante(enlaceVigente.estimacion.captured_at, localeDe(idioma), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), probs: enlaceVigente.estimacion.outcomes.map((o, i) => `${o} ${porCiento(enlaceVigente.estimacion!.probs[i] * 100, 1)}`).join(' · ') })
              : t('form.enlazadaSinDatos')}
          </span>
          <button type="button" onClick={() => setEnlace(null)} className="underline underline-offset-2 text-(--ink-soft) hover:text-(--ink-strong)">{t('form.quitarEnlace')}</button>
        </p>
      )}

      {!editing && (
        <div className="mb-3">
          <div className="mb-1.5 flex gap-1">
            <ModeTab active={!manual} onClick={() => setManual(false)}>
              {t('form.desdePartido')}
            </ModeTab>
            <ModeTab active={manual} onClick={() => setManual(true)}>
              {t('form.aMano')}
            </ModeTab>
          </div>
          {!manual &&
            (candidates == null ? (
              <p className="text-[14px] text-(--ink-muted)">{t('form.cargandoPartidos')}</p>
            ) : candidates.length === 0 ? (
              <p className="text-[14px] text-(--ink-muted)">
                {conNodos(t('form.sinPartidos'), { clave: <code className="text-(--ink-soft)">ODDS_API_KEY</code> })}
              </p>
            ) : (
              <>
                <Field label={t('form.partido')} error={errorFor('event')}>
                  <select
                    className={selectClass}
                    value={pickedKey}
                    onChange={(e) => {
                      const key = e.target.value;
                      setPickedKey(key);
                      const c = candidates.find((x) => x.matchKey === key);
                      if (c) {
                        // Otro partido que el del borrador (24-dic): ni su estimación, que el servidor
                        // rechaza, ni su hora valen para este.
                        const otro = key !== origen?.matchKey;
                        setForm((f) => ({
                          ...f,
                          sport: c.sport,
                          league: c.league ?? '',
                          event: c.event,
                          selection: '',
                          odds: '',
                          commence_time: otro && !horaEscrita ? '' : f.commence_time,
                        }));
                        setOrigen({ sport: c.sport, event: c.event, matchKey: c.matchKey, horaDeLaLista: c.commenceTime });
                        setProbs(null);
                        if (otro) setEnlace(null);
                      } else {
                        // «Elige un partido…» otra vez: lo del que se había elegido se va con él.
                        setForm((f) => ({ ...f, league: '', event: '', selection: '', odds: '', commence_time: horaEscrita ? f.commence_time : '' }));
                        setOrigen(null);
                        setProbs(null);
                        setEnlace(null);
                      }
                    }}
                  >
                    <option value="">{t('form.elige')}</option>
                    {candidates.map((c) => (
                      <option key={c.matchKey} value={c.matchKey}>
                        {deporteDe(t, c.sport)} · {c.event} ·{' '}
                        {formatearInstante(c.commenceTime, idioma === 'en' ? 'en-GB' : 'es', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </option>
                    ))}
                  </select>
                </Field>

                {picked && (
                  <div className="mt-2">
                    <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.06em] text-(--ink-muted)">
                      {t('form.aQue')}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {picked.sides.map((s) => {
                        const on = form.selection === s.label;
                        return (
                          <button
                            key={s.label}
                            type="button"
                            onClick={() => {
                              // Todo lo del partido que se ve en la lista, por si entretanto se escribió otro a mano. Y el
                              // mercado: estos precios son siempre de «ganador».
                              setForm((f) => ({
                                ...f,
                                sport: picked.sport,
                                league: picked.league ?? '',
                                event: picked.event,
                                market: 'moneyline',
                                selection: s.label,
                                // The market's price is a suggestion, not a
                                // commitment: it is only pre-filled when we have
                                // one, and it stays editable.
                                odds: s.odds ? String(s.odds) : f.odds,
                              }));
                              setOrigen({ sport: picked.sport, event: picked.event, matchKey: picked.matchKey, horaDeLaLista: picked.commenceTime });
                              setProbs({ model: s.modelProb, market: s.marketProb, selection: s.label, mercado: 'moneyline' });
                            }}
                            className={`rounded-lg px-3 py-2 text-left text-[14px] ring-1 ring-inset transition ${
                              on
                                ? 'bg-(--raised-3) text-(--ink-strong) ring-(--line-strong)'
                                : 'text-(--ink-body) ring-(--line) hover:bg-(--raised)'
                            }`}
                          >
                            <span className="block font-medium">{s.label}</span>
                            <span className="block text-[11px] tabular-nums text-(--ink-muted)">
                              {s.odds ? t('form.cuota', { c: s.odds }) : t('form.sinCuota')}
                              {s.marketProb != null && t('form.mercadoPct', { p: numF(s.marketProb * 100, 0) })}
                              {s.modelProb != null && (
                                <span style={{ color: PROFIT_TEXT }}>
                                  {' '}
                                  {t('form.modeloPct', { p: numF(s.modelProb * 100, 0) })}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {picked.sides.some((s) => s.label === form.selection && s.modelProb == null) && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-(--ink-muted)">
                        {t('form.sinProbModelo')}
                      </p>
                    )}
                  </div>
                )}
              </>
            ))}
        </div>
      )}

      {(manual || editing || picked) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(manual || editing) && (
            <>
              <Field label={t('form.deporte')} error={errorFor('sport')}>
                <select
                  className={selectClass}
                  value={form.sport}
                  onChange={(e) => setForm({ ...form, sport: e.target.value })}
                >
                  {SPORTS.map((s) => (
                    <option key={s} value={s}>
                      {deporteDe(t, s)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('form.evento')} error={errorFor('event')}>
                <input
                  className={inputClass}
                  value={form.event}
                  placeholder="Seahawks vs Patriots"
                  onChange={(e) => setForm({ ...form, event: e.target.value })}
                />
              </Field>
            </>
          )}

          <Field label={t('form.mercado')} error={errorFor('market')}>
            <select
              className={selectClass}
              value={form.market}
              onChange={(e) => setForm({ ...form, market: e.target.value })}
            >
              {MARKETS.map((m) => (
                <option key={m} value={m}>
                  {mercadoDe(t, m)}
                </option>
              ))}
            </select>
          </Field>

          <Field label={t('form.seleccion')} error={errorFor('selection')}>
            <input
              className={inputClass}
              value={form.selection}
              placeholder="Seahawks -3.5"
              onChange={(e) => setForm({ ...form, selection: e.target.value })}
            />
          </Field>

          <Field label={t('form.cuotaDecimal')} error={errorFor('odds')}>
            <input
              className={inputClass}
              value={form.odds}
              inputMode="decimal"
              placeholder="1.85"
              onChange={(e) => setForm({ ...form, odds: e.target.value })}
            />
          </Field>

          <Field label={t('form.cantidad')} error={errorFor('stake')}>
            <input
              className={inputClass}
              value={form.stake}
              inputMode="decimal"
              placeholder="50"
              onChange={(e) => setForm({ ...form, stake: e.target.value })}
            />
          </Field>

          {conRetorno && (
            <Field label={t('form.retorno')} error={errorFor('payout')}>
              <input className={inputClass} value={retorno} inputMode="decimal" autoFocus={cashout} onChange={(e) => setRetorno(e.target.value)} />
            </Field>
          )}

          <Field label={t('form.fecha')} error={errorFor('placed_on')}>
            <input
              type="date"
              className={inputClass}
              value={form.placed_on}
              onChange={(e) => setForm({ ...form, placed_on: e.target.value })}
            />
          </Field>

          <Field label={t('form.horaPartido')} error={errorFor('commence_time')}>
            <input
              type="datetime-local"
              className={inputClass}
              value={vale.hora}
              onChange={(e) => {
                setHoraEscrita(true);
                setForm({ ...form, commence_time: e.target.value });
              }}
            />
            <span className="mt-1 block text-[12px] text-(--ink-muted)">{t('form.horaPartidoNota', { zona: leerZona() })}</span>
          </Field>

          <Field label={t('form.nota')} error={errorFor('notes')} full>
            <input
              className={inputClass}
              value={form.notes}
              placeholder={t('form.notaPlaceholder')}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </Field>

          <Field label={t('form.etiquetas')} error={errorFor('tags')} full>
            <input className={inputClass} value={tags} placeholder={t('form.etiquetasPlaceholder')} onChange={(e) => setTags(e.target.value)} />
          </Field>

          {/* The payout the odds imply, so a typo in either field is visible before
              it becomes a wrong P&L. */}
          <Field label={t('form.moneda')} error={errorFor('currency')}>
            <select className={inputClass} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {editing && editing.currency == null && <option value="">{t('form.monedaSinIndicar')}</option>}
              {MONEDAS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </Field>

          <Payout odds={form.odds} stake={form.stake} moneda={form.currency || null} />
          <div className="sm:col-span-2">
            <Sugerencia odds={Number(String(form.odds).replace(',', '.'))} prob={vale.model} sport={form.sport} />
          </div>

          <div className="sm:col-span-2">
            {sinCampo.map((e) => (
              <p key={`${e.field}-${e.code ?? ''}`} role="alert" className="mb-2 text-[14px] text-[#d95926]">{textoDe(e)}</p>
            ))}
            <button
              onClick={submit}
              disabled={busy}
              className="w-full rounded-lg px-4 py-2.5 text-[16px] font-semibold text-[#0b0d11] transition disabled:opacity-60"
              style={{ backgroundColor: HOME_COLOR }}
            >
              {busy ? t('form.guardando') : editing ? t('form.guardarCambios') : t('form.registrar')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
