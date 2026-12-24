// Qué ficha de backtest calcula cada deporte y qué cambio del archivo la deja vieja.
import { fichaBacktestNhl } from '../nhl/fichaBacktest.ts';
import { fichaBacktestUfc } from '../ufc/fichaBacktest.ts';

export const FICHAS = {
  nhl: { tabla: 'nhl_games', calcular: fichaBacktestNhl },
  ufc: { tabla: 'ufc_fights', calcular: fichaBacktestUfc },
} as const;
export type DeporteConFicha = keyof typeof FICHAS;
