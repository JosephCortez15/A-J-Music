// =====================================================================
//  Exporta a CSV lo que Power BI no puede leer directo de PostgreSQL:
//  los datos de MongoDB.  Uso:  npm run powerbi  ->  carpeta powerbi/
//   - generos_rentables.csv : ingreso del mes atribuido a cada familia de género
//   - actividad_por_genero.csv : reproducciones, saltos y oyentes por familia
// =====================================================================
const fs = require('fs');
const path = require('path');
const { mongo, sql, cerrar } = require('./lib/db');
const { generosRentables, NOMBRE_FAMILIA } = require('./lib/analitica');

const csv = (filas) => [Object.keys(filas[0]).join(','), ...filas.map((f) => Object.values(f).join(','))].join('\n') + '\n';

(async () => {
  const db = await mongo();
  const dir = path.join(__dirname, '..', 'powerbi');
  fs.mkdirSync(dir, { recursive: true });
  const { periodo, filas } = await generosRentables(db, sql);
  fs.writeFileSync(path.join(dir, 'generos_rentables.csv'), csv(filas.map((f) => ({ periodo, ...f }))));
  const act = await db.collection('actividad').aggregate([
    { $match: { accion: { $in: ['play', 'skip'] } } },
    { $group: { _id: '$familia',
      reproducciones: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
      saltos: { $sum: { $cond: [{ $eq: ['$accion', 'skip'] }, 1, 0] } },
      oyentes: { $addToSet: '$id_usuario' } } },
    { $project: { reproducciones: 1, saltos: 1, oyentes: { $size: '$oyentes' } } },
    { $sort: { reproducciones: -1 } },
  ]).toArray();
  fs.writeFileSync(path.join(dir, 'actividad_por_genero.csv'),
    csv(act.map((a) => ({ familia: NOMBRE_FAMILIA[a._id] || a._id, reproducciones: a.reproducciones, saltos: a.saltos, oyentes: a.oyentes }))));
  console.log('CSV para Power BI escritos en', dir);
})()
  .catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; })
  .finally(cerrar);
