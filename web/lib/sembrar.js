// =====================================================================
//  A&J MUSIC - Carga inicial de MongoDB (etapa NoSQL)
//  Uso:  npm run seed  (desde web/), o automático al iniciar si catalogo está vacío
//
//  Crea la base "ajmusic" en MongoDB con 3 colecciones:
//   1. catalogo   -> canciones, álbumes y podcasts con estructura FLEXIBLE
//                    (colaboradores en arreglo, letras sincronizadas anidadas...)
//   2. playlists  -> listas de cada usuario: arreglo de ids de canciones
//   3. actividad  -> logs de reproducción, saltos (skips), likes y búsquedas
//
//  Requisito: haber ejecutado los scripts SQL 01 a 04 (los usuarios y artistas
//  viven en PostgreSQL; aquí solo se guarda su id).
//  Se puede repetir: borra las colecciones y las vuelve a crear.
// =====================================================================
const fs = require('fs');
const path = require('path');
const { sql } = require('./db');
const { familiaDe } = require('./analitica');

// Generador pseudoaleatorio con semilla: los datos salen iguales en cada carga
function rng(semilla) {
  let a = semilla >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Perfiles de escucha con los que se simula el comportamiento de los oyentes.
// K-means debería volver a encontrar estos grupos SIN conocerlos (ese es el punto).
const PERFILES = [
  { nombre: 'folklore_finde', familias: { folklore: 0.72, acustico: 0.14, indie_pop: 0.06, rock: 0.04, urbano: 0.02, podcast: 0.02 }, finde: 0.75, noche: 0.15, skip: 0.08, like: 0.18 },
  { nombre: 'indie_diario', familias: { indie_pop: 0.62, acustico: 0.2, podcast: 0.08, folklore: 0.04, rock: 0.04, urbano: 0.02 }, finde: 0.25, noche: 0.2, skip: 0.06, like: 0.3 },
  { nombre: 'urbano_noche', familias: { urbano: 0.75, indie_pop: 0.1, rock: 0.05, folklore: 0.05, acustico: 0.03, podcast: 0.02 }, finde: 0.45, noche: 0.8, skip: 0.32, like: 0.08 },
  { nombre: 'rock', familias: { rock: 0.7, indie_pop: 0.12, urbano: 0.08, folklore: 0.05, acustico: 0.03, podcast: 0.02 }, finde: 0.35, noche: 0.4, skip: 0.15, like: 0.12 },
];

function elegir(azar, pesos) {            // elige una clave según su peso
  let r = azar(), acum = 0;
  for (const [k, p] of Object.entries(pesos)) { acum += p; if (r <= acum) return k; }
  return Object.keys(pesos)[0];
}

async function sembrar(db, log = console.log) {

  // ---------- 0. Usuarios que existen en PostgreSQL (fuente de verdad) ----------
  const usuarios = await sql(
    `SELECT u.id_usuario, u.tipo_cuenta FROM usuario u
      WHERE NOT EXISTS (SELECT 1 FROM usuario_rol ur WHERE ur.id_usuario = u.id_usuario AND ur.id_rol = 1)
      ORDER BY u.id_usuario`);
  log('Usuarios leídos de PostgreSQL:', usuarios.length);

  // ---------- 1. Colecciones (se borran y se crean otra vez) ----------
  for (const c of ['catalogo', 'playlists', 'actividad']) {
    await db.collection(c).drop().catch(() => {});
  }

  // El catálogo es FLEXIBLE, pero exige lo mínimo con un validador $jsonSchema:
  // todo contenido debe tener tipo, título, artista y duración. Lo demás es libre.
  await db.createCollection('catalogo', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['tipo', 'titulo', 'id_artista', 'duracion_seg', 'generos'],
        properties: {
          tipo: { enum: ['cancion', 'album', 'podcast'] },
          titulo: { bsonType: 'string' },
          id_artista: { bsonType: ['int', 'long', 'double'], description: 'id del artista en PostgreSQL' },
          duracion_seg: { bsonType: ['int', 'long', 'double'], minimum: 1 },
          generos: { bsonType: 'array', minItems: 1 },
        },
      },
    },
  });
  await db.createCollection('playlists');
  await db.createCollection('actividad');

  // ---------- 2. Catálogo ----------
  const catalogo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'nosql', 'datos', 'catalogo.json'), 'utf8'));
  catalogo.forEach((d) => { d.familia = familiaDe(d); d.creado = new Date('2026-09-01T12:00:00Z'); });
  await db.collection('catalogo').insertMany(catalogo);
  log('catalogo:', catalogo.length, 'documentos');

  // ---------- 3. Actividad (logs) de los últimos 60 días ----------
  const reproducibles = catalogo.filter((d) => d.tipo !== 'album');
  const porFamilia = {};
  reproducibles.forEach((d) => { (porFamilia[d.familia] = porFamilia[d.familia] || []).push(d); });

  const azar = rng(2026);
  const hoy = new Date('2026-12-09T23:00:00-04:00');
  const logs = [];
  const busquedas = ['folklore', 'cumbia', 'vale indie', 'rock', 'reggaeton', 'podcast', 'morenada', 'acustico', 'dj illimani', 'caporal'];

  usuarios.forEach((u, idx) => {
    const perfil = PERFILES[idx % PERFILES.length];
    const n = 70 + Math.floor(azar() * 90);                       // 70 a 160 eventos por usuario
    for (let i = 0; i < n; i++) {
      // Día: los de "fin de semana" escuchan más sábado y domingo
      let fecha;
      do {
        fecha = new Date(hoy.getTime() - Math.floor(azar() * 60) * 86400000);
        const dia = fecha.getUTCDay();
        const esFinde = dia === 0 || dia === 6;
        if ((esFinde && azar() < perfil.finde * 2) || (!esFinde && azar() < (1 - perfil.finde) * 0.8)) break;
      } while (true);
      // Hora local (Bolivia): de noche (21-3) o de día (8-20)
      const hora = azar() < perfil.noche ? [21, 22, 23, 0, 1, 2, 3][Math.floor(azar() * 7)] : 8 + Math.floor(azar() * 13);
      fecha = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate(), hora + 4, Math.floor(azar() * 60)));
      const diaLocal = new Date(fecha.getTime() - 4 * 3600000).getUTCDay();

      if (azar() < 0.05) {                                         // a veces busca algo
        logs.push({ id_usuario: u.id_usuario, accion: 'busqueda', texto: busquedas[Math.floor(azar() * busquedas.length)],
          fecha, hora, fin_de_semana: diaLocal === 0 || diaLocal === 6 });
        continue;
      }
      const fam = elegir(azar, perfil.familias);
      const lista = porFamilia[fam] || reproducibles;
      const pista = lista[Math.floor(azar() * lista.length)];
      const salta = azar() < perfil.skip;
      const base = {
        id_usuario: u.id_usuario, id_contenido: pista._id, titulo: pista.titulo, id_artista: pista.id_artista,
        familia: pista.familia, genero: pista.generos[0], tipo_cuenta: u.tipo_cuenta,
        dispositivo: ['Web', 'Android', 'iOS'][Math.floor(azar() * 3)],
        fecha, hora, fin_de_semana: diaLocal === 0 || diaLocal === 6,
      };
      if (salta) {
        logs.push({ ...base, accion: 'skip', segundos: 3 + Math.floor(azar() * 25) });
      } else {
        logs.push({ ...base, accion: 'play', segundos: Math.round(pista.duracion_seg * (0.7 + azar() * 0.3)) });
        if (azar() < perfil.like) logs.push({ ...base, accion: 'like' });
      }
    }
  });
  await db.collection('actividad').insertMany(logs);
  log('actividad:', logs.length, 'eventos');

  // ---------- 4. Playlists de ejemplo ----------
  const playlists = [
    { nombre: 'Previa del Gran Poder', id_usuario: 2, publica: true, canciones: ['trk_002', 'trk_004', 'trk_005', 'trk_026'] },
    { nombre: 'Para estudiar', id_usuario: 2, publica: false, canciones: ['trk_012', 'trk_013', 'trk_014', 'trk_009'] },
    { nombre: 'Viernes en la Zona Sur', id_usuario: 3, publica: true, canciones: ['trk_021', 'trk_022', 'trk_023', 'trk_024', 'trk_025'] },
    { nombre: 'Rock paceño', id_usuario: 4, publica: true, canciones: ['trk_016', 'trk_017', 'trk_018', 'trk_019', 'trk_020'] },
    { nombre: 'Indie de altura', id_usuario: 8, publica: true, canciones: ['trk_007', 'trk_008', 'trk_009', 'trk_011', 'pod_001'] },
  ].map((p) => ({ ...p, creada: new Date('2026-11-20T15:00:00Z'), actualizada: new Date('2026-11-20T15:00:00Z') }));
  await db.collection('playlists').insertMany(playlists);
  log('playlists:', playlists.length, 'documentos');

  // ---------- 5. Índices (consultas rápidas aunque haya millones de logs) ----------
  await db.collection('catalogo').createIndex({ generos: 1 });
  await db.collection('catalogo').createIndex({ id_artista: 1 });
  await db.collection('playlists').createIndex({ id_usuario: 1 });
  await db.collection('actividad').createIndex({ id_usuario: 1, fecha: -1 });
  await db.collection('actividad').createIndex({ id_contenido: 1, accion: 1 });
  log('Índices creados. Carga terminada.');
}

// Actualiza en una base YA cargada (por ejemplo Atlas) los campos nuevos del
// catálogo: audio_url, audio, bpm y la letra completa. No toca playlists ni actividad.
async function actualizarCatalogo(db, log = console.log) {
  const catalogo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'nosql', 'datos', 'catalogo.json'), 'utf8'));
  let n = 0;
  for (const d of catalogo.filter((x) => x.audio_url)) {
    const r = await db.collection('catalogo').updateOne(
      { _id: d._id, $or: [{ audio_url: { $exists: false } }, { 'letra.autoria': { $exists: false } }] },
      { $set: { audio_url: d.audio_url, audio: d.audio, bpm: d.bpm, letra: d.letra } });
    n += r.modifiedCount || 0;
  }
  if (n) log('catalogo: audio y letras actualizados en', n, 'canciones');
  return n;
}

module.exports = { sembrar, actualizarCatalogo };
