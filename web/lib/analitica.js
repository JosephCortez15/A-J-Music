// =====================================================================
//  Analítica de la etapa NoSQL / Minería de datos
//  - familiaDe(): agrupa los géneros en 6 familias para el análisis
//  - caracteristicasPorUsuario(): agregación en MongoDB (una fila por usuario)
//  - kmeans(): el mismo algoritmo que SimpleKMeans de Weka (distancia euclidiana
//    sobre atributos normalizados 0..1)
//  - arff(): exporta el dataset en formato ARFF para abrirlo en Weka
// =====================================================================

const FAMILIAS = ['folklore', 'indie_pop', 'acustico', 'rock', 'urbano', 'podcast'];

const NOMBRE_FAMILIA = {
  folklore: 'Folklore y cumbia',
  indie_pop: 'Indie y pop',
  acustico: 'Acústico',
  rock: 'Rock',
  urbano: 'Urbano y electrónica',
  podcast: 'Podcasts',
};

// Un contenido del catálogo pertenece a una familia según su primer género
function familiaDe(doc) {
  if (doc.tipo === 'podcast') return 'podcast';
  const g = (doc.generos || []).map((x) => x.toLowerCase());
  if (g.some((x) => ['folklore', 'cumbia', 'andino', 'morenada', 'caporal', 'saya', 'huayño'].includes(x))) {
    if (g[0] === 'acústico') return 'acustico';
    return 'folklore';
  }
  if (g.some((x) => ['reggaetón', 'urbano', 'electrónica', 'house'].includes(x))) return 'urbano';
  if (g.some((x) => ['rock', 'hard rock', 'punk'].includes(x))) return 'rock';
  if (g.some((x) => ['acústico', 'folk'].includes(x))) return 'acustico';
  if (g.some((x) => ['indie', 'pop', 'alternativo'].includes(x))) return 'indie_pop';
  return 'indie_pop';
}

// ---------- Características por usuario (agregación en MongoDB) ----------
// Cada documento de "actividad" ya trae familia, hora y si fue fin de semana,
// así la agregación no necesita JOIN ($lookup) con el catálogo.
async function caracteristicasPorUsuario(mdb) {
  const filas = await mdb.collection('actividad').aggregate([
    { $match: { accion: { $in: ['play', 'skip', 'like'] } } },
    {
      $group: {
        _id: '$id_usuario',
        plays: { $sum: { $cond: [{ $eq: ['$accion', 'play'] }, 1, 0] } },
        skips: { $sum: { $cond: [{ $eq: ['$accion', 'skip'] }, 1, 0] } },
        likes: { $sum: { $cond: [{ $eq: ['$accion', 'like'] }, 1, 0] } },
        folklore: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'folklore'] }] }, 1, 0] } },
        indie_pop: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'indie_pop'] }] }, 1, 0] } },
        acustico: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'acustico'] }] }, 1, 0] } },
        rock: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'rock'] }] }, 1, 0] } },
        urbano: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'urbano'] }] }, 1, 0] } },
        podcast: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $eq: ['$familia', 'podcast'] }] }, 1, 0] } },
        fin_semana: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, '$fin_de_semana'] }, 1, 0] } },
        noche: { $sum: { $cond: [{ $and: [{ $eq: ['$accion', 'play'] }, { $or: [{ $gte: ['$hora', 21] }, { $lt: ['$hora', 4] }] }] }, 1, 0] } },
      },
    },
    { $match: { plays: { $gte: 5 } } },   // usuarios con muy poca actividad no se segmentan
    { $sort: { _id: 1 } },
  ]).toArray();

  const r2 = (x) => Math.round(x * 1000) / 1000;
  return filas.map((f) => ({
    id_usuario: f._id,
    reproducciones: f.plays,
    pct_folklore: r2(f.folklore / f.plays),
    pct_indie_pop: r2(f.indie_pop / f.plays),
    pct_acustico: r2(f.acustico / f.plays),
    pct_rock: r2(f.rock / f.plays),
    pct_urbano: r2(f.urbano / f.plays),
    pct_podcast: r2(f.podcast / f.plays),
    tasa_skip: r2(f.skips / (f.plays + f.skips)),
    pct_fin_semana: r2(f.fin_semana / f.plays),
    pct_noche: r2(f.noche / f.plays),
    likes_por_play: r2(f.likes / f.plays),
  }));
}

const ATRIBUTOS = ['pct_folklore', 'pct_indie_pop', 'pct_acustico', 'pct_rock', 'pct_urbano', 'pct_podcast',
  'tasa_skip', 'pct_fin_semana', 'pct_noche', 'likes_por_play'];

// ---------- K-means (como Weka SimpleKMeans) ----------
function rng(semilla) {           // generador pseudoaleatorio con semilla (resultados repetibles)
  let a = semilla >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function kmeans(filas, k = 4, semilla = 10) {
  if (filas.length < k) return { k, grupos: [], sse: 0 };
  // Normalizar cada atributo a 0..1 (Weka lo hace por defecto)
  const min = {}, max = {};
  ATRIBUTOS.forEach((a) => { min[a] = Math.min(...filas.map((f) => f[a])); max[a] = Math.max(...filas.map((f) => f[a])); });
  const X = filas.map((f) => ATRIBUTOS.map((a) => (max[a] > min[a] ? (f[a] - min[a]) / (max[a] - min[a]) : 0)));
  const d2 = (p, q) => p.reduce((s, v, i) => s + (v - q[i]) ** 2, 0);

  let mejor = null;
  for (let intento = 0; intento < 10; intento++) {
    const azar = rng(semilla + intento);
    // Inicialización k-means++ (centros iniciales separados entre sí)
    const centros = [X[Math.floor(azar() * X.length)].slice()];
    while (centros.length < k) {
      const dist = X.map((x) => Math.min(...centros.map((c) => d2(x, c))));
      const total = dist.reduce((s, v) => s + v, 0);
      let r = azar() * total, i = 0;
      while (r > dist[i] && i < X.length - 1) { r -= dist[i]; i++; }
      centros.push(X[i].slice());
    }
    let asign = new Array(X.length).fill(-1);
    for (let it = 0; it < 100; it++) {
      const nueva = X.map((x) => { let b = 0; centros.forEach((c, j) => { if (d2(x, c) < d2(x, centros[b])) b = j; }); return b; });
      const cambio = nueva.some((v, i) => v !== asign[i]);
      asign = nueva;
      centros.forEach((c, j) => {
        const miembros = X.filter((_, i) => asign[i] === j);
        if (miembros.length) for (let a = 0; a < c.length; a++) c[a] = miembros.reduce((s, m) => s + m[a], 0) / miembros.length;
      });
      if (!cambio) break;
    }
    const sse = X.reduce((s, x, i) => s + d2(x, centros[asign[i]]), 0);
    if (!mejor || sse < mejor.sse) mejor = { sse, asign };
  }

  // Describir cada grupo con los promedios SIN normalizar (fáciles de leer)
  const grupos = [];
  for (let j = 0; j < k; j++) {
    const miembros = filas.filter((_, i) => mejor.asign[i] === j);
    if (!miembros.length) continue;
    const centro = {};
    ATRIBUTOS.forEach((a) => { centro[a] = Math.round(1000 * miembros.reduce((s, m) => s + m[a], 0) / miembros.length) / 1000; });
    grupos.push({ centro, usuarios: miembros.map((m) => m.id_usuario), etiqueta: etiquetar(centro) });
  }
  grupos.sort((a, b) => b.usuarios.length - a.usuarios.length);
  grupos.forEach((g, i) => { g.numero = i + 1; });
  return { k, sse: Math.round(mejor.sse * 1000) / 1000, grupos };
}

// Nombre de negocio para un grupo, a partir de su centro
function etiquetar(c) {
  const fams = FAMILIAS.map((f) => [f, c['pct_' + f]]).sort((a, b) => b[1] - a[1]);
  const [fam, pct] = fams[0];
  const base = {
    folklore: 'Fans del folklore', indie_pop: 'Descubridores de indie', acustico: 'Amantes de lo acústico',
    rock: 'Rockeros', urbano: 'Fiesteros urbanos', podcast: 'Oyentes de podcasts',
  }[fam];
  if (pct < 0.4) return 'Oyentes casuales (de todo un poco)';
  let cuando = 'diarios';
  if (c.pct_noche >= 0.5) cuando = 'nocturnos';
  else if (c.pct_fin_semana >= 0.5) cuando = 'de fin de semana';
  return base + ' ' + cuando;
}

// ---------- Exportar a ARFF (Weka) ----------
function arff(filas) {
  const lineas = [
    '% A&J Music - comportamiento de oyentes exportado desde MongoDB (colección actividad)',
    '% Abrir en Weka > Explorer > Open file. Luego Cluster > SimpleKMeans (numClusters = 4).',
    '% Al agrupar, ignorar id_usuario y reproducciones: Cluster > Ignore attributes.',
    '@RELATION ajmusic_oyentes',
    '',
    '@ATTRIBUTE id_usuario NUMERIC',
    '@ATTRIBUTE reproducciones NUMERIC',
    ...ATRIBUTOS.map((a) => '@ATTRIBUTE ' + a + ' NUMERIC'),
    '',
    '@DATA',
    ...filas.map((f) => [f.id_usuario, f.reproducciones, ...ATRIBUTOS.map((a) => f[a])].join(',')),
  ];
  return lineas.join('\n') + '\n';
}

// ---------- Géneros más rentables (para la página y para Power BI) ----------
// El ingreso del último mes cerrado (PostgreSQL) se reparte entre las familias de
// género según las reproducciones de usuarios Premium, que son los que pagan (MongoDB).
async function generosRentables(mdb, sql) {
  const [ultimo] = await sql("SELECT ingresos_totales, TO_CHAR(periodo, 'MM/YYYY') AS periodo FROM oltp.cierre_mensual ORDER BY periodo DESC LIMIT 1");
  const porFamilia = await mdb.collection('actividad').aggregate([
    { $match: { accion: 'play', tipo_cuenta: 'Premium' } },
    { $group: { _id: '$familia', plays_premium: { $sum: 1 } } },
  ]).toArray();
  const total = porFamilia.reduce((s, f) => s + f.plays_premium, 0) || 1;
  const filas = porFamilia.map((f) => ({
    familia: NOMBRE_FAMILIA[f._id] || f._id,
    plays_premium: f.plays_premium,
    pct: Math.round(1000 * f.plays_premium / total) / 10,
    ingreso_atribuido_bs: ultimo ? Math.round(100 * Number(ultimo.ingresos_totales) * f.plays_premium / total) / 100 : 0,
  })).sort((x, y) => y.ingreso_atribuido_bs - x.ingreso_atribuido_bs);
  return { periodo: ultimo?.periodo || null, filas };
}

module.exports = { generosRentables, FAMILIAS, NOMBRE_FAMILIA, ATRIBUTOS, familiaDe, caracteristicasPorUsuario, kmeans, arff };
