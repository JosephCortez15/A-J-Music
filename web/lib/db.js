// =====================================================================
//  Conexiones a las dos bases de datos
//  - PostgreSQL: identidades y dinero (fuente de verdad) + Data Warehouse
//  - MongoDB: catálogo flexible, playlists y logs de actividad
// =====================================================================
const { Pool } = require('pg');
const { MongoClient } = require('mongodb');
const config = require('../config');

// ---------- PostgreSQL ----------
// Cada conexión trabaja sobre el esquema oltp (y public, donde está pgcrypto).
// En la nube el search_path lo fija 04_web.sql a nivel de base de datos.
const pg = config.postgres;
const pool = pg.url
  ? new Pool({ connectionString: pg.url, max: 5,
    ssl: /localhost|127\.0\.0\.1|sslmode=disable/.test(pg.url) ? false : { rejectUnauthorized: false } })
  : new Pool({
    host: pg.host, port: pg.port, user: pg.user, password: pg.password, database: pg.database,
    ssl: pg.ssl ? { rejectUnauthorized: false } : undefined,
    options: '-c search_path=oltp,public',
  });

async function sql(texto, params = []) {
  const r = await pool.query(texto, params);
  return r.rows;
}

// ---------- MongoDB ----------
let mongoDb = null;
let mongoCliente = null;

async function mongo() {
  if (mongoDb) return mongoDb;
  try {
    mongoCliente = new MongoClient(config.mongo.uri, { serverSelectionTimeoutMS: 3000 });
    await mongoCliente.connect();
    mongoDb = mongoCliente.db(config.mongo.database);
    return mongoDb;
  } catch (e) {
    mongoCliente = null;
    const err = new Error('MongoDB no está disponible. Verifique que el servicio MongoDB esté iniciado o la cadena MONGO_URI.');
    err.status = 503;
    throw err;
  }
}

async function cerrar() {
  await pool.end().catch(() => {});
  if (mongoCliente) await mongoCliente.close().catch(() => {});
}

module.exports = { pool, sql, mongo, cerrar };
