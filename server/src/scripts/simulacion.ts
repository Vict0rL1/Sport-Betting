// El Monte Carlo de las temporadas de hoy, liga a liga (simulation/season.ts). Lo lanza el servidor en su
// propio proceso una vez al día (scheduler/trabajosPesados.ts): son 30 s de cálculo seguido.
import { cerrarDb } from '../db.ts';
import { cicloSimulacion } from '../simulation/season.ts';

const r = await cicloSimulacion((m) => console.log(m));
console.log(`simulación: ${r.simuladas} de ${r.ligas} ligas`);
cerrarDb();
