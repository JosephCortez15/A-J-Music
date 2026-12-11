// =====================================================================
//  Configuración de conexiones.
//  - En su computadora: edite los valores por defecto de aquí abajo.
//  - En la nube (Render): se usan variables de entorno, sin tocar este archivo:
//      DATABASE_URL = cadena de conexión de Neon (PostgreSQL)
//      MONGO_URI    = cadena de conexión de MongoDB Atlas
// =====================================================================
module.exports = {
  puerto: Number(process.env.PORT || 3000),

  // PostgreSQL (OLTP + Data Warehouse)
  postgres: {
    url: process.env.DATABASE_URL || '',               // si existe, tiene prioridad (nube)
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'postgres',   // <-- cambiar por la contraseña de pgAdmin
    database: process.env.PGDATABASE || 'ajmusic',
    ssl: process.env.PGSSL === 'true',
  },

  // MongoDB (catálogo, playlists y logs de actividad)
  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017',
    database: process.env.MONGO_DB || 'ajmusic',
  },

  // Si la colección catalogo está vacía al iniciar, cargar los datos de demostración
  autoSembrar: process.env.AUTO_SEED !== 'false',
};
