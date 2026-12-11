// =====================================================================
//  A&J MUSIC - ETAPA NoSQL: consultas de demostración en MongoDB
//  Dónde ejecutarlas: MongoDB Compass > pestaña "_MONGOSH" (abajo), o mongosh.
//  Antes: cargar los datos con  "npm run seed"  desde la carpeta web/.
//  Ejecutar bloque por bloque (copiar y pegar cada uno).
// =====================================================================

use('ajmusic');

// ---------------------------------------------------------------------
// 1. ESQUEMA FLEXIBLE: dos documentos de la MISMA colección con campos distintos
// ---------------------------------------------------------------------
// Una canción con colaboradores (arreglo), letra sincronizada (anidada) e instrumentos
db.catalogo.findOne({ _id: 'trk_001' });
// Un podcast: no tiene letra ni álbum, pero sí temporada, episodio, invitados y capítulos
db.catalogo.findOne({ tipo: 'podcast' });
// ¿Cuántos documentos tienen letra y cuántos no? (en SQL harían falta columnas NULL)
db.catalogo.countDocuments({ letra: { $exists: true } });
db.catalogo.countDocuments({ letra: { $exists: false } });

// ---------------------------------------------------------------------
// 2. CONSULTAS SOBRE ARREGLOS Y DOCUMENTOS ANIDADOS (sin JOIN)
// ---------------------------------------------------------------------
// Canciones de Folklore (busca dentro del arreglo "generos")
db.catalogo.find({ generos: 'Folklore' }, { titulo: 1, artista: 1, generos: 1 });
// Canciones donde alguien toca el charango (busca dentro del arreglo de objetos)
db.catalogo.find({ colaboradores: { $elemMatch: { rol: 'charango' } } }, { titulo: 1, colaboradores: 1 });
// La línea de la letra que suena en el segundo 16 de "Amanecer en el Illimani"
db.catalogo.aggregate([
  { $match: { _id: 'trk_001' } },
  { $unwind: '$letra.lineas' },
  { $match: { 'letra.lineas.t': { $lte: 16 } } },
  { $sort: { 'letra.lineas.t': -1 } },
  { $limit: 1 },
  { $project: { _id: 0, titulo: 1, linea: '$letra.lineas.texto' } },
]);

// ---------------------------------------------------------------------
// 3. VALIDACIÓN: el catálogo es flexible pero exige lo mínimo ($jsonSchema)
// ---------------------------------------------------------------------
// Este insert FALLA: le falta duracion_seg y generos  ->  "Document failed validation"
try {
  db.catalogo.insertOne({ tipo: 'cancion', titulo: 'Sin datos', id_artista: 6 });
} catch (e) { print('Rechazado por el validador: ' + e.message); }

// ---------------------------------------------------------------------
// 4. PLAYLISTS: arreglos que se actualizan con operadores
// ---------------------------------------------------------------------
db.playlists.find({ id_usuario: 2 });
// Agregar una canción (solo si no estaba) y quitar otra
db.playlists.updateOne({ nombre: 'Para estudiar' }, { $addToSet: { canciones: 'trk_015' } });
db.playlists.updateOne({ nombre: 'Para estudiar' }, { $pull: { canciones: 'trk_009' } });
// Ver la playlist con los títulos de sus canciones ($lookup, el "JOIN" de MongoDB)
db.playlists.aggregate([
  { $match: { nombre: 'Para estudiar' } },
  { $lookup: { from: 'catalogo', localField: 'canciones', foreignField: '_id', as: 'detalle' } },
  { $project: { nombre: 1, 'detalle.titulo': 1, 'detalle.artista': 1 } },
]);

// ---------------------------------------------------------------------
// 5. LOGS DE ACTIVIDAD: preguntas de negocio con el pipeline de agregación
// ---------------------------------------------------------------------
// 5.1 ¿Qué géneros se escuchan más y cuáles se saltan más?
db.actividad.aggregate([
  { $match: { accion: { $in: ['play', 'skip'] } } },
  { $group: {
    _id: '$familia',
    plays: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
    skips: { $sum: { $cond: [{ $eq: ['$accion', 'skip'] }, 1, 0] } } } },
  { $project: { plays: 1, skips: 1, tasa_skip_pct: { $round: [{ $multiply: [100, { $divide: ['$skips', { $add: ['$plays', '$skips'] }] }] }, 1] } } },
  { $sort: { plays: -1 } },
]);

// 5.2 Las 5 canciones más escuchadas y cuántos minutos sumaron
db.actividad.aggregate([
  { $match: { accion: 'play' } },
  { $group: { _id: '$titulo', plays: { $sum: 1 }, segundos: { $sum: '$segundos' } } },
  { $project: { plays: 1, minutos: { $round: [{ $divide: ['$segundos', 60] }, 0] } } },
  { $sort: { plays: -1 } },
  { $limit: 5 },
]);

// 5.3 ¿A qué hora se escucha más música? (hora de Bolivia)
db.actividad.aggregate([
  { $match: { accion: 'play' } },
  { $group: { _id: '$hora', plays: { $sum: 1 } } },
  { $sort: { plays: -1 } },
  { $limit: 5 },
]);

// 5.4 ¿Qué buscan los oyentes?
db.actividad.aggregate([
  { $match: { accion: 'busqueda' } },
  { $group: { _id: '$texto', veces: { $sum: 1 } } },
  { $sort: { veces: -1 } },
]);

// 5.5 Estadísticas de un artista (Jorge C. y Los Andinos, id 6 en PostgreSQL)
db.actividad.aggregate([
  { $match: { id_artista: 6, accion: { $in: ['play', 'like'] } } },
  { $group: { _id: '$titulo',
    plays: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
    likes: { $sum: { $cond: [{ $eq: ['$accion', 'like'] }, 1, 0] } },
    oyentes: { $addToSet: '$id_usuario' } } },
  { $project: { plays: 1, likes: 1, oyentes: { $size: '$oyentes' } } },
  { $sort: { plays: -1 } },
]);

// ---------------------------------------------------------------------
// 6. ÍNDICES: la consulta por usuario usa el índice (IXSCAN), no recorre todo (COLLSCAN)
// ---------------------------------------------------------------------
db.actividad.getIndexes();
db.actividad.find({ id_usuario: 2 }).sort({ fecha: -1 }).explain('executionStats').queryPlanner.winningPlan;

// ---------------------------------------------------------------------
// 7. DATASET PARA WEKA: una fila por usuario (esto es lo que exporta "npm run weka")
// ---------------------------------------------------------------------
db.actividad.aggregate([
  { $match: { accion: { $in: ['play', 'skip', 'like'] } } },
  { $group: {
    _id: '$id_usuario',
    plays: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
    skips: { $sum: { $cond: [{ $eq: ['$accion', 'skip'] }, 1, 0] } },
    folklore: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'folklore'] }] }, 1, 0] } },
    urbano: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'urbano'] }] }, 1, 0] } } } },
  { $project: { plays: 1,
    pct_folklore: { $round: [{ $divide: ['$folklore', '$plays'] }, 3] },
    pct_urbano: { $round: [{ $divide: ['$urbano', '$plays'] }, 3] },
    tasa_skip: { $round: [{ $divide: ['$skips', { $add: ['$plays', '$skips'] }] }, 3] } } },
  { $sort: { _id: 1 } },
  { $limit: 10 },
]);
