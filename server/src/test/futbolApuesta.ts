// La mecánica del banco (cierre, topes, pérdidas, señales, abstención) se prueba con partidos de fútbol, y el
// fútbol real está a cero desde el 25-dic por ser peor que el cierre. Importar este fichero le quita ese veredicto
// SOLO en el test: sin él, los que comprueban que no se apuesta por otro motivo pasarían sin comprobar nada.
import { fijarCalibracion, readCalibration } from '../staking/calibration.ts';

const real = readCalibration();
fijarCalibracion({ ...real, football: { ...real.football, beatsMarket: null, vsMarketLogLoss: null } });
