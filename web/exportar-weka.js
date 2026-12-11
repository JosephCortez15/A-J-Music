// =====================================================================
//  Exporta el comportamiento de los oyentes (MongoDB) a un archivo ARFF
//  para Weka.  Uso:  npm run weka   ->  nosql/weka/ajmusic_oyentes.arff
// =====================================================================
const fs = require('fs');
const path = require('path');
const { mongo, cerrar } = require('./lib/db');
const { caracteristicasPorUsuario, arff } = require('./lib/analitica');

(async () => {
  const filas = await caracteristicasPorUsuario(await mongo());
  const destino = path.join(__dirname, '..', 'nosql', 'weka', 'ajmusic_oyentes.arff');
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, arff(filas));
  console.log('Exportados', filas.length, 'usuarios a', destino);
})()
  .catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; })
  .finally(cerrar);
