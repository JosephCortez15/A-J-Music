// =====================================================================
//  A&J MUSIC - Carga inicial de MongoDB (etapa NoSQL)
//  Uso:  npm run seed   (borra y vuelve a crear catalogo, playlists y actividad)
//  La lógica está en lib/sembrar.js; el servidor también la usa al iniciar
//  cuando la colección catalogo está vacía (por ejemplo, en MongoDB Atlas).
// =====================================================================
const { mongo, cerrar } = require('./lib/db');
const { sembrar } = require('./lib/sembrar');

mongo()
  .then((db) => { console.log('Conectado a MongoDB.'); return sembrar(db); })
  .catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; })
  .finally(cerrar);
