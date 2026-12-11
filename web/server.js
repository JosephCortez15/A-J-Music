// =====================================================================
//  A&J MUSIC - Servidor web del proyecto integrador
//  Node.js + Express. Une las tres etapas:
//   - OLTP (PostgreSQL, esquema oltp): registro, login, planes, pagos, regalías
//   - Data Warehouse (PostgreSQL, esquemas bronce/plata/oro): ETL y KPIs
//   - NoSQL (MongoDB): catálogo flexible, playlists, logs y segmentación (K-means)
//  Iniciar:  npm start   ->   http://localhost:3000
// =====================================================================
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const config = require('./config');
const { sql, mongo } = require('./lib/db');
const { NOMBRE_FAMILIA, caracteristicasPorUsuario, kmeans, arff, familiaDe, generosRentables } = require('./lib/analitica');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
const sesiones = new Map();   // token -> { id_usuario, ... }  (en memoria)

// Mensajes claros para los errores que lanza PostgreSQL
function mensajeError(e) {
  if (e.status) return e.message;
  if (e.code === '23505') {                                  // violación de UNIQUE
    if ((e.constraint || '').includes('email')) return 'Ese correo ya está registrado.';
    if ((e.constraint || '').includes('telefono')) return 'Ese número de celular ya tiene un perfil.';
    if ((e.constraint || '').includes('una_suscripcion')) return 'Ya tienes una suscripción activa.';
    if ((e.constraint || '').includes('periodo')) return 'Ese mes ya fue cerrado. Un mes no se cierra dos veces.';
    if ((e.constraint || '').includes('nombre_artistico')) return 'Ese nombre artístico ya existe.';
    return 'El dato ya existe (' + e.constraint + ').';
  }
  if (e.code === '23514') return 'Dato no válido (' + e.constraint + ').';
  if (e.code === 'P0001') return e.message;                  // RAISE EXCEPTION de nuestros triggers y procedimientos
  if (e.code === 'ECONNREFUSED' || e.code === '28P01' || e.code === '3D000') {
    return 'No se pudo conectar a PostgreSQL. Revise config.js (usuario, contraseña y base "ajmusic").';
  }
  return e.message;
}

// Envuelve cada ruta: si algo falla, responde { error } con el mensaje de la base
const ruta = (fn) => async (req, res) => {
  try {
    const r = await fn(req, res);
    if (!res.headersSent) res.json(r ?? { ok: true });
  } catch (e) {
    const status = e.status || (e.code && /^(23|P0)/.test(e.code) ? 400 : 500);
    if (status === 500) console.error(e);
    res.status(status).json({ error: mensajeError(e) });
  }
};

function falla(status, mensaje) { const e = new Error(mensaje); e.status = status; return e; }

async function usuarioActual(id) {
  const [u] = await sql('SELECT * FROM v_usuarios_web WHERE id_usuario = $1', [id]);
  return u;
}

// Middleware de sesión y de rol
function auth(...roles) {
  return async (req, res, next) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '') || String(req.query.token || '');
    const s = sesiones.get(token);
    if (!s) return res.status(401).json({ error: 'Inicie sesión.' });
    try {
      req.usuario = await usuarioActual(s.id_usuario);
      if (!req.usuario || req.usuario.estado !== 'Activo') return res.status(401).json({ error: 'Cuenta no activa.' });
      if (roles.length && !roles.some((r) => req.usuario.roles.includes(r))) {
        return res.status(403).json({ error: 'No tiene permiso para esta sección.' });
      }
      next();
    } catch (e) { res.status(500).json({ error: mensajeError(e) }); }
  };
}

function ipCliente(req) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1').split(',')[0].trim();
  return ip.replace('::ffff:', '').replace('::1', '127.0.0.1');
}

// ---------------------------------------------------------------------
// 1. ACCESO: registro e inicio de sesión (OLTP)
// ---------------------------------------------------------------------
app.get('/api/estado', ruta(async () => {
  const estado = { postgres: false, mongo: false };
  try { await sql('SELECT 1'); estado.postgres = true; } catch (e) { estado.errorPostgres = mensajeError(e); }
  try { const m = await mongo(); await m.command({ ping: 1 }); estado.mongo = true; } catch (e) { estado.errorMongo = e.message; }
  return estado;
}));

app.get('/api/paises', ruta(() => sql('SELECT id_pais, nombre FROM pais ORDER BY nombre')));
app.get('/api/planes', ruta(() => sql('SELECT id_plan, nombre, precio_mensual, duracion_dias FROM plan WHERE activo ORDER BY precio_mensual')));

// Registro: la página manda la HUELLA del dispositivo (texto); la base la convierte
// en hash SHA-256, le asigna su id_dispositivo y el trigger controla los límites.
app.post('/api/registro', ruta(async (req) => {
  const b = req.body || {};
  for (const c of ['nombre', 'apellido', 'email', 'password', 'id_pais', 'telefono', 'huella']) {
    if (!b[c] || String(b[c]).trim() === '') throw falla(400, 'Falta el campo: ' + c);
  }
  if (String(b.password).length < 6) throw falla(400, 'La contraseña debe tener al menos 6 caracteres.');
  const tipo = ['Web', 'Android', 'iOS'].includes(b.tipo) ? b.tipo : 'Web';
  await sql(
    `CALL sp_registrar_usuario($1, $2, $3, crypt($4, gen_salt('bf')), $5, $6, $7, $8, $9)`,
    [b.nombre.trim(), b.apellido.trim(), b.email.trim().toLowerCase(), b.password, Number(b.id_pais),
      b.telefono.replace(/[\s-]/g, ''), ipCliente(req), b.huella, tipo]);
  const [r] = await sql(
    `SELECT r.alerta, r.motivo_alerta, r.id_dispositivo FROM registro_dispositivo r
       JOIN usuario u ON u.id_usuario = r.id_usuario WHERE u.email = $1`, [b.email.trim().toLowerCase()]);
  return { ok: true, alerta: r?.alerta, motivo_alerta: r?.motivo_alerta, id_dispositivo: r?.id_dispositivo };
}));

app.post('/api/login', ruta(async (req) => {
  const { email, password } = req.body || {};
  const [u] = await sql(
    `SELECT id_usuario, estado FROM usuario
      WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND password_hash = crypt($2, password_hash)`, [email || '', password || '']);
  if (!u) throw falla(401, 'Correo o contraseña incorrectos.');
  if (u.estado !== 'Activo') throw falla(403, 'La cuenta está ' + u.estado.toLowerCase() + '.');
  const token = crypto.randomBytes(24).toString('hex');
  sesiones.set(token, { id_usuario: u.id_usuario });
  return { token, usuario: await usuarioActual(u.id_usuario) };
}));

app.post('/api/logout', (req, res) => {
  sesiones.delete((req.headers.authorization || '').replace('Bearer ', ''));
  res.json({ ok: true });
});

app.get('/api/me', auth(), ruta((req) => req.usuario));

// ---------------------------------------------------------------------
// 2. CUENTA Y SUSCRIPCIÓN (OLTP)
// ---------------------------------------------------------------------
app.get('/api/cuenta', auth(), ruta(async (req) => {
  const id = req.usuario.id_usuario;
  const pagos = await sql(
    `SELECT p.nro_comprobante, p.fecha_pago, p.monto, p.metodo_pago, p.estado, pl.nombre AS plan
       FROM pago p JOIN suscripcion s ON s.id_suscripcion = p.id_suscripcion
       JOIN plan pl ON pl.id_plan = s.id_plan
      WHERE s.id_usuario = $1 ORDER BY p.fecha_pago DESC`, [id]);
  const suscripciones = await sql(
    `SELECT s.id_suscripcion, pl.nombre AS plan, s.fecha_inicio, s.fecha_fin, s.estado
       FROM suscripcion s JOIN plan pl ON pl.id_plan = s.id_plan
      WHERE s.id_usuario = $1 ORDER BY s.id_suscripcion DESC`, [id]);
  const historial = await sql(
    'SELECT tipo_anterior, tipo_nuevo, motivo, fecha_cambio FROM historial_cuenta WHERE id_usuario = $1 ORDER BY fecha_cambio DESC', [id]);
  const dispositivos = await sql(
    `SELECT d.id_dispositivo, d.tipo_dispositivo, LEFT(d.huella_hash, 16) || '…' AS huella, r.direccion_ip, r.alerta, r.fecha
       FROM registro_dispositivo r JOIN dispositivo d ON d.id_dispositivo = r.id_dispositivo
      WHERE r.id_usuario = $1`, [id]);
  return { usuario: req.usuario, pagos, suscripciones, historial, dispositivos };
}));

app.post('/api/suscribir', auth(), ruta(async (req) => {
  const { id_plan, metodo } = req.body || {};
  if (!['Tarjeta', 'QR', 'Transferencia'].includes(metodo)) throw falla(400, 'Método de pago no válido.');
  await sql('CALL sp_suscribir($1, $2, $3)', [req.usuario.id_usuario, Number(id_plan), metodo]);
  return { ok: true, usuario: await usuarioActual(req.usuario.id_usuario) };
}));

// ---------------------------------------------------------------------
// 3. CATÁLOGO, REPRODUCCIÓN Y PLAYLISTS (MongoDB)
// ---------------------------------------------------------------------
const LIMITE_SKIPS_FREE = 6;   // regla de negocio: Free salta máximo 6 canciones por hora
const LIMITE_PLAYLISTS_FREE = 3;

// Regla: la letra sincronizada es un beneficio Premium (Free solo ve que existe)
function ocultarLetra(usuario, docs) {
  if (usuario.tipo_cuenta !== 'Premium') docs.forEach((d) => { if (d && d.letra) d.letra = { bloqueada: true }; });
  return docs;
}

function esc(t) { return String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

app.get('/api/catalogo', auth(), ruta(async (req) => {
  const db = await mongo();
  const filtro = { tipo: { $in: ['cancion', 'podcast'] } };
  const q = (req.query.q || '').trim();
  if (q) {
    const re = { $regex: esc(q), $options: 'i' };
    filtro.$or = [{ titulo: re }, { artista: re }, { generos: re }, { 'colaboradores.nombre': re }];
    // La búsqueda también es un log de actividad (sirve para saber qué buscan los oyentes)
    await db.collection('actividad').insertOne(evento(req.usuario, { accion: 'busqueda', texto: q.toLowerCase() }));
  }
  if (req.query.familia) filtro.familia = req.query.familia;
  const docs = await db.collection('catalogo').find(filtro).sort({ tipo: 1, titulo: 1 }).toArray();
  ocultarLetra(req.usuario, docs);
  return { contenidos: docs, familias: NOMBRE_FAMILIA };
}));

function evento(usuario, extra) {
  const ahora = new Date();
  const local = new Date(ahora.getTime() - 4 * 3600000);            // hora de Bolivia (UTC-4)
  return {
    id_usuario: usuario.id_usuario, tipo_cuenta: usuario.tipo_cuenta, dispositivo: 'Web',
    fecha: ahora, hora: local.getUTCHours(), fin_de_semana: [0, 6].includes(local.getUTCDay()), ...extra,
  };
}

// Registrar una acción del reproductor: play, skip o like
app.post('/api/actividad', auth(), ruta(async (req) => {
  const { id_contenido, accion, segundos } = req.body || {};
  if (!['play', 'skip', 'like'].includes(accion)) throw falla(400, 'Acción no válida.');
  const db = await mongo();
  const pista = await db.collection('catalogo').findOne({ _id: id_contenido });
  if (!pista) throw falla(404, 'Contenido no encontrado.');

  if (accion === 'skip' && req.usuario.tipo_cuenta !== 'Premium') {
    const haceUnaHora = new Date(Date.now() - 3600000);
    const n = await db.collection('actividad').countDocuments({ id_usuario: req.usuario.id_usuario, accion: 'skip', fecha: { $gte: haceUnaHora } });
    if (n >= LIMITE_SKIPS_FREE) {
      throw falla(429, `Con la cuenta Free puedes saltar ${LIMITE_SKIPS_FREE} canciones por hora. Pásate a Premium para saltar sin límite.`);
    }
  }
  await db.collection('actividad').insertOne(evento(req.usuario, {
    accion, id_contenido: pista._id, titulo: pista.titulo, id_artista: pista.id_artista,
    familia: pista.familia, genero: pista.generos[0], segundos: Number(segundos) || 0,
  }));
  return { ok: true };
}));

app.get('/api/playlists', auth(), ruta(async (req) => {
  const db = await mongo();
  const listas = await db.collection('playlists').find({ id_usuario: req.usuario.id_usuario }).sort({ creada: 1 }).toArray();
  const ids = [...new Set(listas.flatMap((l) => l.canciones))];
  const docs = ocultarLetra(req.usuario, await db.collection('catalogo').find({ _id: { $in: ids } }).toArray());
  const porId = Object.fromEntries(docs.map((d) => [d._id, d]));
  return listas.map((l) => ({ ...l, detalle: l.canciones.map((c) => porId[c]).filter(Boolean) }));
}));

app.post('/api/playlists', auth(), ruta(async (req) => {
  const nombre = String(req.body?.nombre || '').trim();
  if (!nombre) throw falla(400, 'Ponle un nombre a la playlist.');
  const db = await mongo();
  if (req.usuario.tipo_cuenta !== 'Premium') {
    const n = await db.collection('playlists').countDocuments({ id_usuario: req.usuario.id_usuario });
    if (n >= LIMITE_PLAYLISTS_FREE) throw falla(403, `Con la cuenta Free puedes tener ${LIMITE_PLAYLISTS_FREE} playlists. Pásate a Premium para crear más.`);
  }
  const doc = { nombre, id_usuario: req.usuario.id_usuario, publica: !!req.body.publica, canciones: [], creada: new Date(), actualizada: new Date() };
  const r = await db.collection('playlists').insertOne(doc);
  return { ok: true, _id: r.insertedId };
}));

async function miPlaylist(req) {
  const { ObjectId } = require('mongodb');
  const db = await mongo();
  let _id;
  try { _id = new ObjectId(req.params.id); } catch { throw falla(404, 'Playlist no encontrada.'); }
  const filtro = { _id, id_usuario: req.usuario.id_usuario };
  if (!(await db.collection('playlists').findOne(filtro))) throw falla(404, 'Playlist no encontrada.');
  return { db, filtro };
}

// $addToSet: agrega la canción al arreglo solo si no estaba
app.post('/api/playlists/:id/canciones', auth(), ruta(async (req) => {
  const { db, filtro } = await miPlaylist(req);
  if (!(await db.collection('catalogo').findOne({ _id: req.body?.id_contenido }))) throw falla(404, 'Contenido no encontrado.');
  await db.collection('playlists').updateOne(filtro, { $addToSet: { canciones: req.body.id_contenido }, $set: { actualizada: new Date() } });
}));

// $pull: quita la canción del arreglo
app.delete('/api/playlists/:id/canciones/:cid', auth(), ruta(async (req) => {
  const { db, filtro } = await miPlaylist(req);
  await db.collection('playlists').updateOne(filtro, { $pull: { canciones: req.params.cid }, $set: { actualizada: new Date() } });
}));

app.delete('/api/playlists/:id', auth(), ruta(async (req) => {
  const { db, filtro } = await miPlaylist(req);
  await db.collection('playlists').deleteOne(filtro);
}));

// Recomendaciones: la familia que más escucha el usuario -> lo que aún no escuchó
app.get('/api/recomendaciones', auth(), ruta(async (req) => {
  const db = await mongo();
  const id = req.usuario.id_usuario;
  const gustos = await db.collection('actividad').aggregate([
    { $match: { id_usuario: id, accion: 'play' } },
    { $group: { _id: '$familia', plays: { $sum: 1 } } },
    { $sort: { plays: -1 } },
  ]).toArray();
  const escuchadas = await db.collection('actividad').distinct('id_contenido', { id_usuario: id, accion: 'play' });
  const familia = gustos[0]?._id;
  const populares = await db.collection('actividad').aggregate([
    { $match: { accion: 'play' } },
    { $group: { _id: '$id_contenido', plays: { $sum: 1 } } },
    { $sort: { plays: -1 } },
  ]).toArray();
  const ranking = Object.fromEntries(populares.map((p, i) => [p._id, i]));
  // Candidatas: todo lo que aún no escuchó. Primero su familia favorita, luego la segunda, etc.;
  // dentro de cada familia, lo más popular entre todos los oyentes.
  const ordenFamilia = Object.fromEntries(gustos.map((g, i) => [g._id, i]));
  const recomendadas = await db.collection('catalogo').find({ tipo: { $in: ['cancion', 'podcast'] }, _id: { $nin: escuchadas } }).toArray();
  recomendadas.sort((a, b) => ((ordenFamilia[a.familia] ?? 99) - (ordenFamilia[b.familia] ?? 99)) || ((ranking[a._id] ?? 999) - (ranking[b._id] ?? 999)));
  return {
    gustos: gustos.map((g) => ({ familia: g._id, nombre: NOMBRE_FAMILIA[g._id] || g._id, plays: g.plays })),
    familia_favorita: familia ? NOMBRE_FAMILIA[familia] : null,
    recomendadas: ocultarLetra(req.usuario, recomendadas.slice(0, 8)),
  };
}));

// ---------------------------------------------------------------------
// 4. PANEL DEL ARTISTA (OLTP + MongoDB)
// ---------------------------------------------------------------------
app.get('/api/artista', auth('Artista'), ruta(async (req) => {
  const id = req.usuario.id_usuario;
  const [artista] = await sql(
    `SELECT a.nombre_artistico, a.banco, a.nro_cuenta, a.titular_cuenta, a.fecha_alta, c.porcentaje_regalia, c.fecha_inicio
       FROM artista a LEFT JOIN contrato c ON c.id_artista = a.id_artista AND c.estado = 'Vigente'
      WHERE a.id_artista = $1`, [id]);
  const regalias = await sql(
    `SELECT TO_CHAR(cm.periodo, 'MM/YYYY') AS periodo, cm.ingresos_totales, o.monto, o.estado
       FROM orden_pago o JOIN cierre_mensual cm ON cm.id_cierre = o.id_cierre
      WHERE o.id_artista = $1 ORDER BY cm.periodo DESC`, [id]);
  const db = await mongo();
  const canciones = await db.collection('catalogo').find({ id_artista: id }).sort({ titulo: 1 }).toArray();
  const estadisticas = await db.collection('actividad').aggregate([
    { $match: { id_artista: id, accion: { $in: ['play', 'skip', 'like'] } } },
    { $group: {
      _id: '$id_contenido',
      plays: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
      skips: { $sum: { $cond: [{ $eq: ['$accion', 'skip'] }, 1, 0] } },
      likes: { $sum: { $cond: [{ $eq: ['$accion', 'like'] }, 1, 0] } },
      oyentes: { $addToSet: '$id_usuario' } } },
    { $project: { plays: 1, skips: 1, likes: 1, oyentes: { $size: '$oyentes' } } },
  ]).toArray();
  const est = Object.fromEntries(estadisticas.map((e) => [e._id, e]));
  return { artista, regalias, canciones: canciones.map((c) => ({ ...c, est: est[c._id] || { plays: 0, skips: 0, likes: 0, oyentes: 0 } })) };
}));

// Subir contenido: la estructura es libre (colaboradores, letra, etc.), MongoDB no exige columnas fijas
app.post('/api/artista/contenido', auth('Artista'), ruta(async (req) => {
  const b = req.body || {};
  const db = await mongo();
  const id = req.usuario.id_usuario;
  const [a] = await sql('SELECT nombre_artistico FROM artista WHERE id_artista = $1', [id]);
  const tipo = b.tipo === 'podcast' ? 'podcast' : 'cancion';
  const generos = String(b.generos || '').split(',').map((g) => g.trim()).filter(Boolean);
  if (!b.titulo || !generos.length || !(Number(b.duracion_seg) > 0)) throw falla(400, 'Título, géneros y duración son obligatorios.');
  const n = await db.collection('catalogo').countDocuments({ tipo });
  const doc = {
    _id: (tipo === 'podcast' ? 'pod_' : 'trk_') + String(n + 100).padStart(3, '0') + '_' + crypto.randomBytes(2).toString('hex'),
    tipo, titulo: String(b.titulo).trim(), id_artista: id, artista: a.nombre_artistico,
    duracion_seg: Number(b.duracion_seg), generos, fecha_lanzamiento: String(new Date().getFullYear()), creado: new Date(),
  };
  const colab = String(b.colaboradores || '').split(',').map((c) => c.trim()).filter(Boolean);
  if (colab.length) doc.colaboradores = colab.map((c) => { const [nombre, rol] = c.split(':'); return { nombre: nombre.trim(), rol: (rol || 'invitado').trim() }; });
  const lineas = String(b.letra || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lineas.length) doc.letra = { sincronizada: true, idioma: 'es', lineas: lineas.map((texto, i) => ({ t: i * 8, texto })) };
  if (tipo === 'podcast') {
    doc.episodio = Number(b.episodio) || 1;
    doc.invitados = String(b.invitados || '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  doc.familia = familiaDe(doc);
  await db.collection('catalogo').insertOne(doc);
  return { ok: true, documento: doc };
}));

// ---------------------------------------------------------------------
// 5. ADMINISTRACIÓN: OLTP
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// AYUDA Y SOPORTE: reportes de problemas guardados en MongoDB (colección soporte)
// Se puede reportar sin iniciar sesión (por ejemplo, si no puede entrar).
// ---------------------------------------------------------------------
const TEMAS_SOPORTE = ['Cuenta y acceso', 'Pagos y suscripción', 'Reproducción y letras', 'Playlists', 'Artistas y regalías', 'Otro'];
app.post('/api/soporte', ruta(async (req) => {
  const b = req.body || {};
  const tema = TEMAS_SOPORTE.includes(b.tema) ? b.tema : 'Otro';
  const mensaje = String(b.mensaje || '').trim().slice(0, 1500);
  let email = String(b.email || '').trim().toLowerCase().slice(0, 120);
  if (mensaje.length < 10) throw falla(400, 'Cuéntenos el problema con un poco más de detalle (mínimo 10 caracteres).');
  const ticket = { _id: 'TCK-' + Date.now().toString(36).toUpperCase(), tema, mensaje, estado: 'Abierto', fecha: new Date(),
    navegador: String(req.headers['user-agent'] || '').slice(0, 200) };
  // Si tiene la sesión abierta, se guarda quién es (el usuario vive en PostgreSQL; aquí solo su id)
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const s = sesiones.get(token);
  if (s) {
    const u = await usuarioActual(s.id_usuario);
    if (u) { Object.assign(ticket, { id_usuario: u.id_usuario, nombre: u.nombre + ' ' + u.apellido, tipo_cuenta: u.tipo_cuenta }); email = email || u.email; }
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw falla(400, 'Escriba un correo válido para poder responderle.');
  ticket.email = email;
  const db = await mongo();
  await db.collection('soporte').insertOne(ticket);
  return { ok: true, ticket: ticket._id };
}));
app.get('/api/soporte/temas', (req, res) => res.json(TEMAS_SOPORTE));

const admin = auth('Administrador');

app.get('/api/admin/soporte', admin, ruta(async () => {
  const db = await mongo();
  const tickets = await db.collection('soporte').find({}).sort({ fecha: -1 }).limit(100).toArray();
  const porTema = await db.collection('soporte').aggregate([{ $group: { _id: '$tema', total: { $sum: 1 }, abiertos: { $sum: { $cond: [{ $eq: ['$estado', 'Abierto'] }, 1, 0] } } } }, { $sort: { total: -1 } }]).toArray();
  return { tickets, porTema };
}));
app.post('/api/admin/soporte/:id/estado', admin, ruta(async (req) => {
  const estado = req.body?.estado === 'Abierto' ? 'Abierto' : 'Resuelto';
  const db = await mongo();
  const r = await db.collection('soporte').updateOne({ _id: req.params.id }, { $set: { estado, atendido_por: req.usuario.id_usuario, fecha_estado: new Date() } });
  if (!r.matchedCount) throw falla(404, 'Reporte no encontrado.');
  return { ok: true };
}));

app.get('/api/admin/oltp', admin, ruta(async () => ({
  usuarios: await sql('SELECT id_usuario, nombre, apellido, email, tipo_cuenta, estado, pais, roles, plan_activo FROM v_usuarios_web ORDER BY id_usuario'),
  ingresos_por_plan: await sql('SELECT * FROM v_ingresos_por_plan ORDER BY ingresos_bs DESC'),
  pagos_fallidos: (await sql('SELECT * FROM v_tasa_pagos_fallidos'))[0],
  alertas: await sql('SELECT * FROM v_registros_con_alerta'),
  dispositivos: await sql('SELECT * FROM v_cuentas_por_dispositivo LIMIT 15'),
  regalias: await sql('SELECT * FROM v_regalias_por_artista ORDER BY total_cobrado_bs DESC'),
  cierres: await sql(`SELECT TO_CHAR(periodo, 'MM/YYYY') AS periodo, total_suscriptores_activos, ingresos_totales, total_regalias, fecha_ejecucion FROM cierre_mensual ORDER BY periodo`),
  pagos_recientes: await sql(
    `SELECT p.id_pago, u.nombre || ' ' || u.apellido AS usuario, p.nro_comprobante, p.fecha_pago, p.monto, p.metodo_pago, p.estado
       FROM pago p JOIN suscripcion s ON s.id_suscripcion = p.id_suscripcion JOIN usuario u ON u.id_usuario = s.id_usuario
      ORDER BY p.fecha_pago DESC LIMIT 10`),
})));

app.post('/api/admin/dispositivo/:id', admin, ruta(async (req) => {
  await sql('UPDATE dispositivo SET bloqueado = $2 WHERE id_dispositivo = $1', [Number(req.params.id), !!req.body?.bloqueado]);
}));

app.post('/api/admin/cobro', admin, ruta(async (req) => {
  await sql('CALL sp_cobro_renovacion($1, $2)', [Number(req.body?.id_usuario), !!req.body?.aprobado]);
  return { ok: true, usuario: await usuarioActual(Number(req.body?.id_usuario)) };
}));

app.post('/api/admin/cierre', admin, ruta(async (req) => {
  const periodo = String(req.body?.periodo || '');                  // 'AAAA-MM'
  if (!/^\d{4}-\d{2}$/.test(periodo)) throw falla(400, 'Periodo no válido (AAAA-MM).');
  await sql('CALL sp_cierre_mensual($1)', [periodo + '-01']);
}));

app.post('/api/admin/artista', admin, ruta(async (req) => {
  const b = req.body || {};
  await sql('CALL sp_convertir_en_artista($1, $2, $3, $4, $5)',
    [Number(b.id_usuario), b.nombre_artistico, b.banco, b.nro_cuenta, Number(b.porcentaje)]);
}));

// ---------------------------------------------------------------------
// 6. ADMINISTRACIÓN: DATA WAREHOUSE (capa oro)
// ---------------------------------------------------------------------
app.post('/api/admin/etl', admin, ruta(async () => {
  const t0 = Date.now();
  await sql('CALL oro.sp_ejecutar_etl()');
  return { ok: true, milisegundos: Date.now() - t0 };
}));

app.get('/api/admin/dw', admin, ruta(async () => ({
  rentabilidad: await sql('SELECT * FROM oro.v_kpi_rentabilidad_mensual ORDER BY anio, mes'),
  churn: await sql('SELECT * FROM oro.v_kpi_churn_mensual ORDER BY anio, mes'),
  paises: await sql('SELECT * FROM oro.v_kpi_ingresos_por_pais ORDER BY usuarios DESC'),
  metodos: await sql('SELECT * FROM oro.v_kpi_metodos_pago ORDER BY intentos DESC'),
  riesgo: await sql('SELECT * FROM oro.v_kpi_riesgo_cuentas ORDER BY total_usuarios DESC'),
  capas: (await sql(`SELECT
      (SELECT COUNT(*) FROM bronce.usuario) AS bronce_usuarios, (SELECT COUNT(*) FROM bronce.pago) AS bronce_pagos,
      (SELECT COUNT(*) FROM plata.usuario)  AS plata_usuarios,  (SELECT COUNT(*) FROM plata.pago)  AS plata_pagos,
      (SELECT COUNT(*) FROM oro.dim_usuario) AS oro_usuarios,   (SELECT COUNT(*) FROM oro.fact_pagos) AS oro_pagos,
      (SELECT COUNT(*) FROM oro.fact_regalias) AS oro_regalias, (SELECT COUNT(*) FROM oro.fact_cambios_cuenta) AS oro_cambios`))[0],
  log: await sql('SELECT capa, proceso, registros_procesados, observacion, fecha_ejecucion FROM oro.log_etl ORDER BY id_log DESC LIMIT 12'),
})));

// ---------------------------------------------------------------------
// 7. ADMINISTRACIÓN: NoSQL y MINERÍA DE DATOS
// ---------------------------------------------------------------------
app.get('/api/admin/nosql', admin, ruta(async () => {
  const db = await mongo();
  const act = db.collection('actividad');
  const porFamilia = await act.aggregate([
    { $match: { accion: { $in: ['play', 'skip'] } } },
    { $group: { _id: '$familia',
      plays: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
      skips: { $sum: { $cond: [{ $eq: ['$accion', 'skip'] }, 1, 0] } },
      plays_premium: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$tipo_cuenta', 'Premium'] }] }, 1, 0] } },
      oyentes: { $addToSet: '$id_usuario' } } },
    { $project: { plays: 1, skips: 1, plays_premium: 1, oyentes: { $size: '$oyentes' },
      tasa_skip: { $round: [{ $multiply: [100, { $divide: ['$skips', { $add: ['$plays', '$skips'] }] }] }, 1] } } },
    { $sort: { plays: -1 } },
  ]).toArray();
  const topCanciones = await act.aggregate([
    { $match: { accion: 'play' } },
    { $group: { _id: '$id_contenido', titulo: { $first: '$titulo' }, plays: { $sum: 1 }, minutos: { $sum: '$segundos' } } },
    { $sort: { plays: -1 } }, { $limit: 8 },
    { $project: { titulo: 1, plays: 1, minutos: { $round: [{ $divide: ['$minutos', 60] }, 0] } } },
  ]).toArray();
  const busquedas = await act.aggregate([
    { $match: { accion: 'busqueda' } },
    { $group: { _id: '$texto', veces: { $sum: 1 } } },
    { $sort: { veces: -1 } }, { $limit: 8 },
  ]).toArray();
  const porHora = await act.aggregate([
    { $match: { accion: 'play' } },
    { $group: { _id: '$hora', plays: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).toArray();
  const totales = {
    catalogo: await db.collection('catalogo').countDocuments({}),
    playlists: await db.collection('playlists').countDocuments({}),
    eventos: await act.countDocuments({}),
  };
  // Ejemplo de documentos con estructura distinta (flexibilidad del esquema)
  const ejemplos = [
    await db.collection('catalogo').findOne({ _id: 'trk_001' }),
    await db.collection('catalogo').findOne({ tipo: 'podcast' }),
  ].filter(Boolean);

  // "Géneros más rentables": cruce de PostgreSQL (ingresos) con MongoDB (escuchas Premium)
  const { periodo: periodoRentable, filas: rentables } = await generosRentables(db, sql);
  return {
    totales, ejemplos, busquedas, porHora, topCanciones, periodo_rentable: periodoRentable,
    porFamilia: porFamilia.map((f) => ({ ...f, nombre: NOMBRE_FAMILIA[f._id] || f._id })),
    rentables,
  };
}));

app.get('/api/admin/segmentos', admin, ruta(async (req) => {
  const db = await mongo();
  const filas = await caracteristicasPorUsuario(db);
  const k = Math.min(Math.max(Number(req.query.k) || 4, 2), 6);
  const resultado = kmeans(filas, k);
  const nombres = Object.fromEntries((await sql('SELECT id_usuario, nombre || \' \' || apellido AS nombre FROM usuario')).map((u) => [u.id_usuario, u.nombre]));
  resultado.grupos.forEach((g) => { g.nombres = g.usuarios.map((id) => nombres[id] || ('#' + id)); });
  return { usuarios_analizados: filas.length, ...resultado };
}));

app.get('/api/admin/weka.arff', admin, async (req, res) => {
  try {
    const filas = await caracteristicasPorUsuario(await mongo());
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ajmusic_oyentes.arff"');
    res.send(arff(filas));
  } catch (e) { res.status(e.status || 500).json({ error: mensajeError(e) }); }
});

// Cualquier otra ruta /api inexistente
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));

app.listen(config.puerto, async () => {
  console.log('A&J Music listo en http://localhost:' + config.puerto);
  console.log('PostgreSQL: ' + (config.postgres.url ? 'DATABASE_URL (nube)' : config.postgres.host + ':' + config.postgres.port + '/' + config.postgres.database)
    + ' · MongoDB: ' + (config.mongo.uri.startsWith('mongodb+srv') ? 'Atlas (nube)' : config.mongo.uri));
  // Comprobaciones al iniciar (no detienen el servidor si algo falta)
  try {
    const [r] = await sql("SELECT to_regclass('oltp.v_usuarios_web') IS NOT NULL AS ok, current_setting('search_path') AS sp");
    if (!r.ok) console.warn('AVISO: falta ejecutar los scripts SQL 01 a 04 en esta base.');
    else if (!r.sp.includes('oltp')) console.warn('AVISO: ejecute 04_web.sql y reinicie (search_path sin oltp).');
  } catch (e) { console.warn('AVISO PostgreSQL:', mensajeError(e)); }
  if (config.autoSembrar) {
    try {
      const db = await mongo();
      if ((await db.collection('catalogo').countDocuments({})) === 0) {
        console.log('MongoDB vacío: cargando datos de demostración...');
        await require('./lib/sembrar').sembrar(db);
      } else {
        await require('./lib/sembrar').actualizarCatalogo(db);
      }
    } catch (e) { console.warn('AVISO MongoDB:', e.message); }
  }
});
