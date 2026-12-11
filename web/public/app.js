// =====================================================================
//  A&J Music - aplicación web (una sola página, sin frameworks)
//  Habla con el servidor por /api/... y dibuja cada pantalla.
// =====================================================================

// ---------- Utilidades ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const vista = $('#vista');
// Escapa texto para insertarlo en HTML (los datos nunca se insertan sin escapar)
const e = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bs = (n) => Number(n || 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n) => Number(n || 0).toLocaleString('es-BO');
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const fecha = (f) => (f ? new Date(f).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fechaCorta = (f) => (f ? new Date(f).toLocaleDateString('es-BO', { timeZone: 'UTC' }) : '—');

let sesion = { token: null, usuario: null };
try { sesion = JSON.parse(localStorage.getItem('ajmusic') || '{}'); if (!sesion.token) sesion = { token: null, usuario: null }; } catch { /* sin almacenamiento */ }
function guardarSesion() { try { localStorage.setItem('ajmusic', JSON.stringify(sesion)); } catch { /* nada */ } }

async function api(ruta, opciones = {}) {
  const r = await fetch('/api' + ruta, {
    method: opciones.method || (opciones.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(sesion.token ? { Authorization: 'Bearer ' + sesion.token } : {}) },
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  const datos = await r.json().catch(() => ({}));
  if (r.status === 401 && sesion.token) { sesion = { token: null, usuario: null }; guardarSesion(); location.hash = '#/login'; }
  if (!r.ok) throw new Error(datos.error || 'Error ' + r.status);
  return datos;
}

let temporizadorAviso;
function aviso(texto, tipo = 'exito') {
  const a = $('#aviso');
  a.textContent = texto;
  a.className = 'mostrar ' + tipo;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => { a.className = ''; }, tipo === 'error' ? 6000 : 3500);
}

const tiene = (rol) => sesion.usuario?.roles?.includes(rol);
const esPremium = () => sesion.usuario?.tipo_cuenta === 'Premium';

function barras(filas, etiqueta, valor, formato = num) {
  const max = Math.max(...filas.map((f) => Number(f[valor]) || 0), 1);
  return '<div class="barras">' + filas.map((f) => `
    <div class="barra"><span>${e(f[etiqueta])}</span>
      <div class="fondo"><div class="relleno" style="width:${(100 * (Number(f[valor]) || 0) / max).toFixed(1)}%"></div></div>
      <span class="valor">${e(formato(f[valor]))}</span></div>`).join('') + '</div>';
}

function tabla(filas, columnas) {
  if (!filas?.length) return '<p class="tenue">Sin datos.</p>';
  return `<div class="tabla"><table><thead><tr>${columnas.map((c) => `<th class="${c.num ? 'num' : ''}">${e(c.t)}</th>`).join('')}</tr></thead>
    <tbody>${filas.map((f) => `<tr>${columnas.map((c) => `<td class="${c.num ? 'num' : ''}">${c.html ? c.html(f) : e(c.f ? c.f(f[c.k], f) : f[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// ---------- Huella del dispositivo ----------
// La página junta datos técnicos del navegador. Se envían como texto y la base
// de datos los convierte en un hash SHA-256 (fn_obtener_dispositivo).
function huellaDispositivo() {
  let canvas = '';
  try {
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    x.textBaseline = 'top'; x.font = '14px Arial'; x.fillText('A&J Music ♪', 2, 2);
    canvas = c.toDataURL().slice(-32);
  } catch { /* sin canvas */ }
  return [
    navigator.userAgent, navigator.language, screen.width + 'x' + screen.height, screen.colorDepth,
    Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.hardwareConcurrency || '', navigator.maxTouchPoints || 0, canvas,
  ].join('|');
}
function tipoDispositivo() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  return 'Web';
}
async function sha256(texto) {
  if (!window.crypto?.subtle) return '(el navegador no permite calcularlo aquí)';
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// =====================================================================
//  PANTALLAS
// =====================================================================

// ---------- Inicio de sesión ----------
async function pantallaLogin() {
  vista.innerHTML = `
  <div class="acceso">
    <div class="marca"><span class="logo">♪</span> A&amp;J Music</div>
    <div class="tarjeta">
      <h1>Iniciar sesión</h1>
      <p class="tenue">Música boliviana independiente, en streaming.</p>
      <form id="f-login" class="formulario">
        <label>Correo<input name="email" type="email" required autocomplete="username"></label>
        <label>Contraseña<input name="password" type="password" required autocomplete="current-password"></label>
        <button>Entrar</button>
      </form>
      <p>¿No tienes cuenta? <a href="#/registro">Regístrate</a> · <a href="#/ayuda">¿Problemas para entrar? Ayuda</a></p>
    </div>
    <div class="tarjeta" style="margin-top:14px">
      <h3>Cuentas de demostración</h3>
      <p class="tenue" style="margin:0 0 8px">Contraseña de todas: <code>demo123</code></p>
      <div class="fila" id="demos"></div>
    </div>
    <p id="estado-bd" class="tenue" style="font-size:13px"></p>
  </div>`;
  const demos = [['Administrador', 'admin@ajmusic.bo'], ['Oyente Premium', 'luis.mamani@mail.com'], ['Oyente Free', 'carla.quispe@mail.com'], ['Artista', 'jorge.condori@mail.com']];
  $('#demos').innerHTML = demos.map(([r, m]) => `<button class="secundario chico" data-m="${e(m)}">${e(r)}</button>`).join('');
  $$('#demos button').forEach((b) => b.onclick = () => { $('[name=email]').value = b.dataset.m; $('[name=password]').value = 'demo123'; });
  $('#f-login').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    try {
      const r = await api('/login', { body: { email: f.get('email'), password: f.get('password') } });
      sesion = { token: r.token, usuario: r.usuario }; guardarSesion();
      location.hash = tiene('Administrador') ? '#/admin' : '#/explorar';
    } catch (err) { aviso(err.message, 'error'); }
  };
  try {
    const s = await api('/estado');
    $('#estado-bd').textContent = `PostgreSQL: ${s.postgres ? 'conectado ✓' : 'sin conexión ✗'} · MongoDB: ${s.mongo ? 'conectado ✓' : 'sin conexión ✗'}`;
  } catch { /* nada */ }
}

// ---------- Registro ----------
async function pantallaRegistro() {
  const huella = huellaDispositivo();
  vista.innerHTML = `
  <div class="acceso" style="max-width:620px">
    <div class="marca"><span class="logo">♪</span> A&amp;J Music</div>
    <div class="tarjeta">
      <h1>Crear cuenta</h1>
      <p class="tenue">Un número de celular = un perfil. Máximo 2 cuentas por dispositivo.</p>
      <form id="f-reg" class="formulario dos">
        <label>Nombre<input name="nombre" required></label>
        <label>Apellido<input name="apellido" required></label>
        <label class="completo">Correo<input name="email" type="email" required></label>
        <label>Contraseña (mín. 6)<input name="password" type="password" minlength="6" required></label>
        <label>País<select name="id_pais" id="paises"></select></label>
        <label class="completo">Celular<input name="telefono" placeholder="+591 7xxxxxxx" required></label>
        <div class="completo">
          <div class="tenue" style="font-size:13px;margin-bottom:5px">Huella de este dispositivo (${e(tipoDispositivo())}), se toma sola:</div>
          <div class="huella" id="huella-texto"></div>
          <div class="tenue" style="font-size:13px;margin:8px 0 5px">La base de datos la guardará solo como hash SHA-256:</div>
          <div class="huella" id="huella-hash">calculando…</div>
        </div>
        <button class="completo">Crear cuenta</button>
      </form>
      <p><a href="#/login">Ya tengo cuenta</a></p>
    </div>
  </div>`;
  $('#huella-texto').textContent = huella;
  $('#huella-hash').textContent = await sha256(huella);
  try {
    const paises = await api('/paises');
    $('#paises').innerHTML = paises.map((p) => `<option value="${p.id_pais}" ${p.nombre === 'Bolivia' ? 'selected' : ''}>${e(p.nombre)}</option>`).join('');
  } catch (err) { aviso(err.message, 'error'); }
  $('#f-reg').onsubmit = async (ev) => {
    ev.preventDefault();
    const datos = Object.fromEntries(new FormData(ev.target));
    try {
      const r = await api('/registro', { body: { ...datos, huella, tipo: tipoDispositivo() } });
      aviso(r.alerta ? 'Cuenta creada (con alerta: ' + r.motivo_alerta + '). Ya puedes iniciar sesión.' : 'Cuenta creada. Ya puedes iniciar sesión.');
      location.hash = '#/login';
    } catch (err) { aviso(err.message, 'error'); }
  };
}

// ---------- Explorar el catálogo (MongoDB) ----------
let familiaElegida = '';
let misPlaylists = [];
async function cargarMisPlaylists() { try { misPlaylists = await api('/playlists'); } catch { misPlaylists = []; } }

function tarjetaContenido(c) {
  const colab = (c.colaboradores || []).map((x) => x.nombre + ' (' + x.rol + ')').join(', ');
  return `<div class="tarjeta cancion">
    <div class="fila espacio"><span class="etiqueta">${c.tipo === 'podcast' ? 'Podcast · ep. ' + e(c.episodio) : e(c.generos.join(' · '))}</span>
      <span class="tenue" style="font-size:12px">${mmss(c.duracion_seg)}</span></div>
    <h3 style="margin-top:10px">${e(c.titulo)}</h3>
    <div class="meta">${e(c.artista)}${colab ? '<br>con ' + e(colab) : ''}${c.invitados?.length ? '<br>invitados: ' + e(c.invitados.join(', ')) : ''}</div>
    <div class="acciones">
      <button class="chico" data-play="${e(c._id)}">▶ Reproducir</button>
      ${misPlaylists.length ? `<select class="chico" data-agregar="${e(c._id)}"><option value="">+ Playlist</option>${misPlaylists.map((p) => `<option value="${e(p._id)}">${e(p.nombre)}</option>`).join('')}</select>` : ''}
    </div></div>`;
}

let catalogoActual = [];
function activarTarjetas(raiz) {
  $$('[data-play]', raiz).forEach((b) => b.onclick = () => reproducir(catalogoActual.find((c) => c._id === b.dataset.play)));
  $$('[data-agregar]', raiz).forEach((s) => s.onchange = async () => {
    if (!s.value) return;
    try { await api('/playlists/' + s.value + '/canciones', { body: { id_contenido: s.dataset.agregar } }); aviso('Agregada a la playlist.'); await cargarMisPlaylists(); }
    catch (err) { aviso(err.message, 'error'); }
    s.value = '';
  });
}

async function pantallaExplorar() {
  vista.innerHTML = `
    <h1>Explorar</h1>
    <p class="tenue">El catálogo vive en MongoDB: cada canción o podcast es un documento con su propia estructura.</p>
    <form id="f-buscar" class="fila"><input name="q" placeholder="Buscar canción, artista, género o colaborador" style="flex:1;min-width:220px"><button>Buscar</button></form>
    <div class="chips" id="familias"></div>
    <div class="rejilla" id="resultados"><p class="tenue">Cargando…</p></div>`;
  await cargarMisPlaylists();
  const cargar = async (q = '') => {
    try {
      const r = await api('/catalogo?q=' + encodeURIComponent(q) + '&familia=' + familiaElegida);
      catalogoActual = r.contenidos;
      $('#familias').innerHTML = `<button data-f="" class="${familiaElegida ? '' : 'activo'}">Todo</button>` +
        Object.entries(r.familias).map(([k, n]) => `<button data-f="${e(k)}" class="${familiaElegida === k ? 'activo' : ''}">${e(n)}</button>`).join('');
      $$('#familias button').forEach((b) => b.onclick = () => { familiaElegida = b.dataset.f; cargar($('[name=q]').value); });
      $('#resultados').innerHTML = r.contenidos.length ? r.contenidos.map(tarjetaContenido).join('') : '<p class="tenue">No se encontró nada.</p>';
      activarTarjetas($('#resultados'));
    } catch (err) { $('#resultados').innerHTML = `<p class="tenue">${e(err.message)}</p>`; }
  };
  $('#f-buscar').onsubmit = (ev) => { ev.preventDefault(); cargar(new FormData(ev.target).get('q')); };
  cargar();
}

// ---------- Reproductor (audio real) ----------
// Cada canción del catálogo (MongoDB) trae "audio_url". Si el archivo dura menos
// que la canción (pista de demostración en bucle), se repite hasta completar
// duracion_seg. Si no hay audio (podcasts), el tiempo se simula.
const audio = $('#audio');
const rep = { pista: null, t: 0, dur: 0, pausado: false, intervalo: null, like: false, conAudio: false, completo: false, previo: 0, linea: -2 };
let volumen = 0.8;
try { volumen = Number(localStorage.getItem('ajmusic-vol') ?? 0.8); } catch { /* nada */ }
let panelPreferido = true;
try { panelPreferido = localStorage.getItem('ajmusic-panel') !== 'no'; } catch { /* nada */ }
$('#rep-volumen').value = volumen;

// Portada generada a partir del género (color) y las iniciales del título
function colorDe(p) {
  const g = (p.generos || [''])[0];
  let h = 0; for (const c of g) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `linear-gradient(135deg, hsl(${h} 70% 48%), hsl(${(h + 50) % 360} 65% 28%))`;
}
const iniciales = (t) => (String(t).trim()[0] || '♪').toUpperCase();
function pintarPortada(el, p, ondas = false) {
  el.style.background = colorDe(p);
  el.innerHTML = e(iniciales(p.titulo)) + (ondas ? '<div class="ondas">' + '<i></i>'.repeat(14) + '</div>' : '');
}

function lineaActual() {
  const l = rep.pista?.letra;
  if (!l?.lineas?.length) return -1;
  let idx = -1;
  l.lineas.forEach((x, i) => { if (rep.t >= x.t) idx = i; });
  return idx;
}

function reproducir(pista) {
  if (!pista) return;
  if (rep.pista) terminar(false);
  Object.assign(rep, { pista, t: 0, dur: pista.duracion_seg, pausado: false, like: false, conAudio: !!pista.audio_url, completo: false, previo: 0, linea: -2 });
  $('#reproductor').hidden = false;
  $('#rep-titulo').textContent = pista.titulo;
  $('#rep-artista').textContent = pista.artista;
  pintarPortada($('#rep-portada'), pista);
  $('#rep-dur').textContent = mmss(rep.dur);
  $('#rep-like').classList.remove('activo');
  $('#rep-pausa').textContent = '❚❚';
  $('#rep-modo').textContent = rep.conAudio ? '' : 'sin audio · simulado';
  $('#rep-modo').hidden = rep.conAudio;
  if (rep.conAudio) {
    audio.src = pista.audio_url;
    audio.volume = volumen;
    audio.play().catch(() => { rep.pausado = true; $('#rep-pausa').textContent = '▶'; aviso('Toca ▶ para empezar a escuchar.'); });
  } else { audio.pause(); audio.removeAttribute('src'); }
  if ('mediaSession' in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: pista.titulo, artist: pista.artista, album: pista.album?.titulo || 'A&J Music' });
  }
  if (panelPreferido && innerWidth > 900) abrirPanel(true);
  pintarPanel();
  actualizar();
  clearInterval(rep.intervalo);
  rep.intervalo = setInterval(tick, 250);
}

// Si el archivo es una canción completa (90 s o más) se usa su duración real
audio.addEventListener('loadedmetadata', () => {
  if (!rep.conAudio) return;
  rep.completo = audio.duration >= 90;
  audio.loop = !rep.completo;
  if (rep.completo) { rep.dur = audio.duration; $('#rep-dur').textContent = mmss(rep.dur); }
});
audio.addEventListener('ended', () => { if (rep.pista && rep.completo) finDeCancion(); });
audio.addEventListener('error', () => {
  if (!rep.pista || !rep.conAudio) return;
  rep.conAudio = false; $('#rep-modo').hidden = false; $('#rep-modo').textContent = 'audio no encontrado · simulado';
});

function tick() {
  if (!rep.pista || rep.pausado) return;
  if (rep.conAudio) {
    if (rep.completo) rep.t = audio.currentTime;
    else {
      // avanza lo mismo que avanzó el audio (si dio la vuelta al bucle, suma lo que faltaba)
      let d = audio.currentTime - rep.previo;
      if (d < -1 && audio.duration) d += audio.duration;
      if (d > 0 && d < 3) rep.t += d;
      rep.previo = audio.currentTime;
    }
  } else rep.t += 0.25;
  rep.t = Math.min(rep.t, rep.dur);
  actualizar();
  if (rep.t >= rep.dur - 0.05) finDeCancion();
}

function actualizar() {
  if (!rep.pista) return;
  $('#rep-t').textContent = mmss(rep.t);
  $('#rep-progreso').style.width = (100 * rep.t / rep.dur) + '%';
  const l = rep.pista.letra;
  const idx = lineaActual();
  $('#rep-letra').textContent = !l ? '' : l.bloqueada ? '🔒 Letra: solo Premium' : idx < 0 ? '♪ intro instrumental' : l.lineas[idx].texto;
  if (idx !== rep.linea) { rep.linea = idx; marcarLetra(idx); }
  const sonando = !rep.pausado;
  $$('#panel-contenido .ondas i').forEach((b) => { b.style.height = sonando ? (15 + Math.random() * 85) + '%' : '12%'; });
}

function marcarLetra(idx) {
  const caja = $('#panel-contenido .letra-completa');
  if (!caja) return;
  $$('.linea', caja).forEach((el) => {
    const i = Number(el.dataset.i);
    el.classList.toggle('actual', i === idx);
    el.classList.toggle('pasada', i < idx);
  });
  const el = $(`.linea[data-i="${idx}"]`, caja);
  if (el && document.body.classList.contains('con-panel')) caja.scrollTo({ top: el.offsetTop - caja.offsetTop - caja.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  else if (idx < 0) caja.scrollTo({ top: 0 });
}

// Ir a un segundo de la canción (barra de progreso, letra o +15 s)
function buscar(seg) {
  if (!rep.pista) return;
  rep.t = Math.max(0, Math.min(seg, rep.dur - 0.5));
  if (rep.conAudio && audio.duration) {
    audio.currentTime = rep.completo ? rep.t : rep.t % audio.duration;
    rep.previo = audio.currentTime;
  }
  actualizar();
}
$('#rep-pista').onclick = (ev) => { const r = ev.currentTarget.getBoundingClientRect(); buscar(rep.dur * (ev.clientX - r.left) / r.width); };
$('#rep-velocidad').onclick = () => buscar(rep.t + 15);
$('#rep-volumen').oninput = (ev) => { volumen = Number(ev.target.value); audio.volume = volumen; try { localStorage.setItem('ajmusic-vol', volumen); } catch { /* nada */ } };

// Al terminar o detener: si escuchó 30 s o más cuenta como reproducción ("play")
async function terminar(completa) {
  const p = rep.pista;
  clearInterval(rep.intervalo);
  audio.pause();
  rep.pista = null;
  if (!p) return;
  if (completa || rep.t >= 30) {
    try { await api('/actividad', { body: { id_contenido: p._id, accion: 'play', segundos: Math.round(rep.t) } }); } catch (err) { aviso(err.message, 'error'); }
  }
}
function siguienteDe(p) {
  const lista = (catalogoActual.length ? catalogoActual : [p]).filter((c) => c.tipo !== 'album');
  const i = lista.findIndex((c) => c._id === p._id);
  return lista.slice(i + 1).concat(lista.slice(0, Math.max(i, 0))).filter((c) => c._id !== p._id);
}
async function finDeCancion() {
  const p = rep.pista;
  if (!p) return;
  await terminar(true);
  const sig = siguienteDe(p)[0];
  if (sig) reproducir(sig); else detenerTodo();
}
function detenerTodo() {
  terminar(false);
  audio.pause();
  $('#reproductor').hidden = true;
  cerrarPanel();
}
$('#rep-pausa').onclick = () => {
  if (!rep.pista) return;
  rep.pausado = !rep.pausado;
  $('#rep-pausa').textContent = rep.pausado ? '▶' : '❚❚';
  if (rep.conAudio) { if (rep.pausado) audio.pause(); else audio.play().then(() => { rep.previo = audio.currentTime; }).catch(() => {}); }
  actualizar();
};
$('#rep-detener').onclick = () => detenerTodo();
$('#rep-like').onclick = async () => {
  if (!rep.pista || rep.like) return;
  try { await api('/actividad', { body: { id_contenido: rep.pista._id, accion: 'like' } }); rep.like = true; $('#rep-like').classList.add('activo'); aviso('Te gusta “' + rep.pista.titulo + '”.'); }
  catch (err) { aviso(err.message, 'error'); }
};
// Saltar antes de 30 s es un "skip". La cuenta Free tiene un límite por hora.
$('#rep-saltar').onclick = async () => {
  if (!rep.pista) return;
  const p = rep.pista;
  if (rep.t < 30) {
    try { await api('/actividad', { body: { id_contenido: p._id, accion: 'skip', segundos: Math.round(rep.t) } }); }
    catch (err) { aviso(err.message, 'error'); return; }
    clearInterval(rep.intervalo); audio.pause(); rep.pista = null;
  } else { await terminar(false); }
  const sig = siguienteDe(p)[0];
  if (sig) reproducir(sig); else detenerTodo();
};

// ---------- Panel desplegable (derecha): portada, letra sincronizada, créditos y cola ----------
function abrirPanel(auto = false) {
  document.body.classList.add('con-panel');
  $('#panel-ahora').setAttribute('aria-hidden', 'false');
  $('#rep-panel').classList.add('activo');
  if (!auto) { panelPreferido = true; try { localStorage.setItem('ajmusic-panel', 'si'); } catch { /* nada */ } }
  rep.linea = -2; actualizar();
}
function cerrarPanel(manual = false) {
  document.body.classList.remove('con-panel');
  $('#panel-ahora').setAttribute('aria-hidden', 'true');
  $('#rep-panel').classList.remove('activo');
  if (manual) { panelPreferido = false; try { localStorage.setItem('ajmusic-panel', 'no'); } catch { /* nada */ } }
}
$('#rep-panel').onclick = () => (document.body.classList.contains('con-panel') ? cerrarPanel(true) : abrirPanel());
$('#panel-cerrar').onclick = () => cerrarPanel(true);

function pintarPanel() {
  const caja = $('#panel-contenido');
  const p = rep.pista;
  if (!p) { caja.innerHTML = '<p class="tenue">Elige una canción para empezar.</p>'; return; }
  const l = p.letra;
  let letra;
  if (!l) letra = '<p class="tenue">Este contenido no tiene letra.</p>';
  else if (l.bloqueada) letra = `<div class="letra-bloqueada"><b>🔒 La letra sincronizada es de Premium</b>
      <p class="tenue" style="margin:6px 0 10px">Con Premium ves la letra al ritmo de la canción, saltas sin límite y creas playlists ilimitadas.</p>
      <a href="#/cuenta"><button class="chico">Pasarme a Premium</button></a></div>`;
  else letra = `<div class="letra-completa">${l.lineas.map((x, i) =>
      (x.parte ? `<div class="parte">${e(x.parte)}</div>` : '') + `<div class="linea" data-i="${i}" data-t="${x.t}" title="Ir a ${mmss(x.t)}">${e(x.texto)}</div>`).join('')}</div>
      ${l.autoria ? `<p class="tenue" style="font-size:12px;margin-top:8px">${e(l.autoria)}</p>` : ''}`;
  const colab = (p.colaboradores || []).map((c) => `${e(c.nombre)} <span>· ${e(c.rol)}</span>`);
  const creditos = [
    ...colab,
    p.instrumentos?.length ? `<span>Instrumentos:</span> ${e(p.instrumentos.join(', '))}` : '',
    p.bpm ? `<span>Tempo:</span> ${e(p.bpm)} BPM` : '',
    p.sello ? `<span>Sello:</span> ${e(p.sello)}` : '',
    p.audio?.licencia ? `<span>Audio:</span> ${e(p.audio.licencia)}` : '',
  ].filter(Boolean);
  const cola = siguienteDe(p).slice(0, 4);
  caja.innerHTML = `
    <div class="portada grande" id="panel-portada"></div>
    <h2>${e(p.titulo)}</h2>
    <div class="meta">${e(p.artista)}${p.album?.titulo ? ' · ' + e(p.album.titulo) : ''}${p.fecha_lanzamiento ? ' · ' + e(String(p.fecha_lanzamiento).slice(0, 4)) : ''}</div>
    <div class="chips" style="margin-top:10px">${(p.generos || []).map((g) => `<span class="etiqueta">${e(g)}</span>`).join(' ')}</div>
    <div class="seccion"><b>Letra</b>${letra}</div>
    ${creditos.length ? `<div class="seccion"><b>Créditos</b><div class="creditos">${creditos.map((c) => '<div>' + c + '</div>').join('')}</div></div>` : ''}
    ${cola.length ? `<div class="seccion"><b>A continuación</b><div class="cola">${cola.map((c) => `<button data-cola="${e(c._id)}"><span class="portada mini" data-portada="${e(c._id)}"></span><span><b>${e(c.titulo)}</b><br><span class="tenue" style="font-size:13px">${e(c.artista)}</span></span></button>`).join('')}</div></div>` : ''}`;
  pintarPortada($('#panel-portada'), p, true);
  cola.forEach((c) => pintarPortada($(`[data-portada="${c._id}"]`, caja), c));
  $$('.linea', caja).forEach((el) => el.onclick = () => buscar(Number(el.dataset.t)));
  $$('[data-cola]', caja).forEach((b) => b.onclick = () => reproducir(cola.find((c) => c._id === b.dataset.cola)));
  rep.linea = -2;
}
pintarPanel();

// ---------- Playlists (MongoDB) ----------
async function pantallaPlaylists() {
  vista.innerHTML = `<h1>Mis playlists</h1>
    <p class="tenue">Cada playlist es un documento con un arreglo de ids de canciones. ${esPremium() ? '' : 'Con la cuenta Free puedes tener hasta 3.'}</p>
    <form id="f-pl" class="fila"><input name="nombre" placeholder="Nombre de la nueva playlist" required style="flex:1;min-width:200px">
      <label class="fila" style="flex-direction:row"><input type="checkbox" name="publica"> pública</label><button>Crear</button></form>
    <div id="listas" style="margin-top:18px;display:grid;gap:14px"></div>`;
  $('#f-pl').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    try { await api('/playlists', { body: { nombre: f.get('nombre'), publica: !!f.get('publica') } }); aviso('Playlist creada.'); pantallaPlaylists(); }
    catch (err) { aviso(err.message, 'error'); }
  };
  try {
    await cargarMisPlaylists();
    catalogoActual = misPlaylists.flatMap((p) => p.detalle);
    $('#listas').innerHTML = misPlaylists.length ? misPlaylists.map((p) => `
      <div class="tarjeta"><div class="fila espacio"><h3>${e(p.nombre)} <span class="etiqueta">${p.publica ? 'pública' : 'privada'}</span></h3>
        <button class="peligro chico" data-borrar="${e(p._id)}">Eliminar playlist</button></div>
        ${p.detalle.length ? tabla(p.detalle, [
          { t: 'Título', k: 'titulo' }, { t: 'Artista', k: 'artista' }, { t: 'Duración', k: 'duracion_seg', f: mmss },
          { t: '', html: (c) => `<button class="chico" data-play="${e(c._id)}">▶</button> <button class="secundario chico" data-quitar="${e(p._id)}|${e(c._id)}">Quitar</button>` },
        ]) : '<p class="tenue">Vacía. Agrega canciones desde Explorar.</p>'}
      </div>`).join('') : '<p class="tenue">Todavía no tienes playlists.</p>';
    activarTarjetas($('#listas'));
    $$('[data-borrar]').forEach((b) => b.onclick = async () => { await api('/playlists/' + b.dataset.borrar, { method: 'DELETE' }); aviso('Playlist eliminada.'); pantallaPlaylists(); });
    $$('[data-quitar]').forEach((b) => b.onclick = async () => { const [pl, c] = b.dataset.quitar.split('|'); await api('/playlists/' + pl + '/canciones/' + c, { method: 'DELETE' }); pantallaPlaylists(); });
  } catch (err) { $('#listas').innerHTML = `<p class="tenue">${e(err.message)}</p>`; }
}

// ---------- Para ti (recomendaciones) ----------
async function pantallaParaTi() {
  vista.innerHTML = '<h1>Para ti</h1><p class="tenue">Cargando…</p>';
  try {
    await cargarMisPlaylists();
    const r = await api('/recomendaciones');
    catalogoActual = r.recomendadas;
    vista.innerHTML = `<h1>Para ti</h1>
      <p class="tenue">Calculado con tus reproducciones guardadas en MongoDB${r.familia_favorita ? ': lo que más escuchas es <b>' + e(r.familia_favorita) + '</b>' : ''}.</p>
      <div class="rejilla-2"><div class="tarjeta"><h3>Lo que más escuchas</h3>${r.gustos.length ? barras(r.gustos, 'nombre', 'plays') : '<p class="tenue">Escucha algunas canciones y vuelve aquí.</p>'}</div></div>
      <h2>Recomendado (todavía no lo escuchaste)</h2>
      <div class="rejilla" id="recos">${r.recomendadas.map(tarjetaContenido).join('')}</div>`;
    activarTarjetas($('#recos'));
  } catch (err) { vista.innerHTML = `<h1>Para ti</h1><p class="tenue">${e(err.message)}</p>`; }
}

// ---------- Mi cuenta (OLTP) ----------
async function pantallaCuenta() {
  vista.innerHTML = '<h1>Mi cuenta</h1><p class="tenue">Cargando…</p>';
  try {
    const [c, planes] = await Promise.all([api('/cuenta'), api('/planes')]);
    sesion.usuario = c.usuario; guardarSesion(); pintarMenu();
    const u = c.usuario;
    vista.innerHTML = `<h1>Mi cuenta</h1>
      <div class="rejilla-2">
        <div class="tarjeta"><h3>${e(u.nombre)} ${e(u.apellido)}</h3>
          <p class="tenue" style="margin:0">${e(u.email)} · ${e(u.telefono || 'sin celular')} · ${e(u.pais)}</p>
          <p>Cuenta <span class="etiqueta ${u.tipo_cuenta === 'Premium' ? 'premium' : ''}">${e(u.tipo_cuenta)}</span> ${u.plan_activo ? '· plan ' + e(u.plan_activo) : ''}</p>
          <p class="tenue" style="margin:0;font-size:13px">Roles: ${e(u.roles.join(', '))}</p></div>
        <div class="tarjeta"><h3>Beneficios Premium</h3>
          <p class="tenue" style="margin:0">Saltos ilimitados (Free: 6 por hora) · letras sincronizadas · playlists ilimitadas (Free: 3).</p></div>
      </div>
      <h2>Planes</h2>
      <div class="rejilla">${planes.map((p) => `<div class="tarjeta"><h3>${e(p.nombre)}</h3><p style="font-size:24px;margin:6px 0">Bs ${bs(p.precio_mensual)}<span class="tenue" style="font-size:13px"> / ${p.duracion_dias} días</span></p>
        <div class="fila"><select data-metodo="${p.id_plan}"><option>QR</option><option>Tarjeta</option><option>Transferencia</option></select>
        <button class="chico" data-plan="${p.id_plan}" ${u.plan_activo ? 'disabled' : ''}>Suscribirme</button></div></div>`).join('')}</div>
      ${u.plan_activo ? '<p class="tenue">Ya tienes una suscripción activa (regla: una sola a la vez).</p>' : ''}
      <h2>Pagos</h2>${tabla(c.pagos, [{ t: 'Comprobante', k: 'nro_comprobante' }, { t: 'Fecha', k: 'fecha_pago', f: fecha }, { t: 'Plan', k: 'plan' }, { t: 'Método', k: 'metodo_pago' }, { t: 'Monto (Bs)', k: 'monto', f: bs, num: true }, { t: 'Estado', html: (f) => `<span class="etiqueta ${f.estado === 'Aprobado' ? 'ok' : 'mal'}">${e(f.estado)}</span>` }])}
      <h2>Historial de la cuenta</h2>${tabla(c.historial, [{ t: 'Fecha', k: 'fecha_cambio', f: fecha }, { t: 'De', k: 'tipo_anterior' }, { t: 'A', k: 'tipo_nuevo' }, { t: 'Motivo', k: 'motivo' }])}
      <h2>Dispositivos registrados</h2>${tabla(c.dispositivos, [{ t: 'Id', k: 'id_dispositivo' }, { t: 'Tipo', k: 'tipo_dispositivo' }, { t: 'Huella (hash)', k: 'huella' }, { t: 'IP', k: 'direccion_ip' }, { t: 'Alerta', k: 'alerta', f: (a) => (a ? 'Sí' : 'No') }])}`;
    $$('[data-plan]').forEach((b) => b.onclick = async () => {
      try {
        const r = await api('/suscribir', { body: { id_plan: Number(b.dataset.plan), metodo: $(`[data-metodo="${b.dataset.plan}"]`).value } });
        sesion.usuario = r.usuario; guardarSesion(); aviso('¡Pago aprobado! Ahora eres Premium.'); pantallaCuenta();
      } catch (err) { aviso(err.message, 'error'); }
    });
  } catch (err) { vista.innerHTML = `<h1>Mi cuenta</h1><p class="tenue">${e(err.message)}</p>`; }
}

// ---------- Panel del artista ----------
async function pantallaArtista() {
  vista.innerHTML = '<h1>Panel de artista</h1><p class="tenue">Cargando…</p>';
  try {
    const r = await api('/artista');
    catalogoActual = r.canciones;
    const a = r.artista;
    vista.innerHTML = `<h1>${e(a.nombre_artistico)}</h1>
      <p class="tenue">Contrato vigente: <b>${e(a.porcentaje_regalia)} %</b> de los ingresos del mes · ${e(a.banco)} · cuenta ${e(a.nro_cuenta)} (${e(a.titular_cuenta)})</p>
      <h2>Regalías (PostgreSQL, generadas por el cierre mensual)</h2>
      ${tabla(r.regalias, [{ t: 'Mes', k: 'periodo' }, { t: 'Ingresos de la plataforma (Bs)', k: 'ingresos_totales', f: bs, num: true }, { t: 'Tu regalía (Bs)', k: 'monto', f: bs, num: true }, { t: 'Estado', k: 'estado' }])}
      <h2>Tus contenidos (MongoDB)</h2>
      ${tabla(r.canciones, [{ t: 'Título', k: 'titulo' }, { t: 'Tipo', k: 'tipo' }, { t: 'Géneros', k: 'generos', f: (g) => g.join(', ') },
        { t: 'Reproducciones', html: (c) => num(c.est.plays), num: true }, { t: 'Oyentes', html: (c) => num(c.est.oyentes), num: true },
        { t: 'Saltos', html: (c) => num(c.est.skips), num: true }, { t: 'Likes', html: (c) => num(c.est.likes), num: true },
        { t: '', html: (c) => (c.tipo === 'album' ? '' : `<button class="chico" data-play="${e(c._id)}">▶</button>`) }])}
      <h2>Publicar contenido</h2>
      <div class="tarjeta"><p class="tenue" style="margin-top:0">MongoDB no exige columnas fijas: los campos opcionales solo se guardan si los llenas.</p>
      <form id="f-subir" class="formulario dos">
        <label>Tipo<select name="tipo"><option value="cancion">Canción</option><option value="podcast">Podcast</option></select></label>
        <label>Título<input name="titulo" required></label>
        <label>Géneros (separados por coma)<input name="generos" placeholder="Folklore, Andino" required></label>
        <label>Duración (segundos)<input name="duracion_seg" type="number" min="1" value="200" required></label>
        <label class="completo">Colaboradores (opcional: Nombre:rol, Nombre:rol)<input name="colaboradores" placeholder="Hilda Mamani:voz, Banda Pagador:bronces"></label>
        <label class="completo">Letra (opcional, una línea por renglón)<textarea name="letra"></textarea></label>
        <label>Episodio (podcast)<input name="episodio" type="number" min="1"></label>
        <label>Invitados (podcast)<input name="invitados"></label>
        <button class="completo">Publicar</button>
      </form></div>
      <h3 style="margin-top:16px">Documento guardado</h3><pre class="json" id="doc-nuevo">—</pre>`;
    activarTarjetas(vista);
    $('#f-subir').onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const res = await api('/artista/contenido', { body: Object.fromEntries(new FormData(ev.target)) });
        aviso('Publicado en el catálogo.');
        $('#doc-nuevo').textContent = JSON.stringify(res.documento, null, 2);
        ev.target.reset();
      } catch (err) { aviso(err.message, 'error'); }
    };
  } catch (err) { vista.innerHTML = `<h1>Panel de artista</h1><p class="tenue">${e(err.message)}</p>`; }
}

// ---------- Administración ----------
let pestanaAdmin = 'oltp';
async function pantallaAdmin() {
  vista.innerHTML = `<h1>Administración</h1>
    <p class="tenue">Las tres etapas del proyecto en un solo lugar.</p>
    <div class="pestanas">
      <button data-p="oltp">1 · Transaccional (OLTP)</button><button data-p="dw">2 · Data Warehouse</button>
      <button data-p="nosql">3 · NoSQL (MongoDB)</button><button data-p="segmentos">4 · Segmentos (Weka / K-means)</button><button data-p="soporte">Soporte</button>
    </div><div id="admin-contenido"><p class="tenue">Cargando…</p></div>`;
  $$('.pestanas button').forEach((b) => {
    b.classList.toggle('activo', b.dataset.p === pestanaAdmin);
    b.onclick = () => { pestanaAdmin = b.dataset.p; pantallaAdmin(); };
  });
  const caja = $('#admin-contenido');
  try {
    if (pestanaAdmin === 'oltp') await adminOltp(caja);
    if (pestanaAdmin === 'dw') await adminDw(caja);
    if (pestanaAdmin === 'nosql') await adminNosql(caja);
    if (pestanaAdmin === 'segmentos') await adminSegmentos(caja);
    if (pestanaAdmin === 'soporte') await adminSoporte(caja);
  } catch (err) { caja.innerHTML = `<p class="tenue">${e(err.message)}</p>`; }
}

async function adminOltp(caja) {
  const d = await api('/admin/oltp');
  const premium = d.usuarios.filter((u) => u.plan_activo);
  const oyentes = d.usuarios.filter((u) => !u.roles.includes('Artista') && !u.roles.includes('Administrador'));
  const ingresos = d.ingresos_por_plan.reduce((s, x) => s + Number(x.ingresos_bs), 0);
  caja.innerHTML = `
    <div class="kpis">
      <div class="tarjeta kpi"><div class="valor">${num(d.usuarios.length)}</div><div class="nombre">usuarios</div></div>
      <div class="tarjeta kpi"><div class="valor">${num(premium.length)}</div><div class="nombre">con suscripción activa</div></div>
      <div class="tarjeta kpi"><div class="valor">Bs ${bs(ingresos)}</div><div class="nombre">ingresos aprobados</div></div>
      <div class="tarjeta kpi"><div class="valor mal">${e(d.pagos_fallidos?.porcentaje_fallidos ?? 0)} %</div><div class="nombre">pagos fallidos</div></div>
    </div>
    <div class="rejilla-2" style="margin-top:16px">
      <div class="tarjeta"><h3>Cobro de renovación</h3><p class="tenue" style="margin-top:0;font-size:13px">Si el cobro falla, <b>trg_pago_fallido</b> baja la cuenta a Free sin borrar al usuario.</p>
        <div class="fila"><select id="cobro-u">${premium.map((u) => `<option value="${u.id_usuario}">${e(u.nombre + ' ' + u.apellido)} · ${e(u.plan_activo)}</option>`).join('') || '<option value="">Nadie con suscripción activa</option>'}</select>
        <button class="chico" id="cobro-ok">Cobro aprobado</button><button class="peligro chico" id="cobro-mal">Simular tarjeta rechazada</button></div></div>
      <div class="tarjeta"><h3>Cierre mensual (regalías)</h3><p class="tenue" style="margin-top:0;font-size:13px"><b>sp_cierre_mensual</b> calcula lo que se debe a cada artista con contrato vigente.</p>
        <div class="fila"><input type="month" id="cierre-mes" value="${new Date().toISOString().slice(0, 7)}"><button class="chico" id="cierre">Ejecutar cierre</button></div></div>
      <div class="tarjeta"><h3>Convertir oyente en artista</h3>
        <div class="formulario dos"><select id="art-u">${oyentes.map((u) => `<option value="${u.id_usuario}">${e(u.nombre + ' ' + u.apellido)}</option>`).join('')}</select>
          <input id="art-nombre" placeholder="Nombre artístico"><input id="art-banco" placeholder="Banco"><input id="art-cuenta" placeholder="Nro. de cuenta">
          <input id="art-pct" type="number" step="0.5" min="0.5" max="100" value="3" title="% de regalía"><button class="chico" id="art">Convertir en artista</button></div></div>
    </div>
    <h2>Dispositivos (identificador único por dispositivo)</h2>
    ${tabla(d.dispositivos, [{ t: 'Id', k: 'id_dispositivo' }, { t: 'Tipo', k: 'tipo_dispositivo' }, { t: 'Cuentas', k: 'cuentas', num: true }, { t: 'Usuarios', k: 'usuarios' },
      { t: 'Estado', html: (x) => (x.bloqueado ? '<span class="etiqueta mal">Bloqueado</span>' : '<span class="etiqueta ok">Activo</span>') },
      { t: '', html: (x) => `<button class="${x.bloqueado ? 'secundario' : 'peligro'} chico" data-disp="${x.id_dispositivo}" data-b="${x.bloqueado ? '0' : '1'}">${x.bloqueado ? 'Desbloquear' : 'Bloquear'}</button>` }])}
    <h2>Registros con alerta (IP compartida)</h2>
    ${tabla(d.alertas, [{ t: 'Usuario', k: 'nombre' }, { t: 'IP', k: 'direccion_ip' }, { t: 'Dispositivo', k: 'id_dispositivo' }, { t: 'Motivo', k: 'motivo_alerta' }])}
    <div class="rejilla-2">
      <div><h2>Ingresos por plan</h2>${barras(d.ingresos_por_plan, 'plan', 'ingresos_bs', (v) => 'Bs ' + bs(v))}</div>
      <div><h2>Regalías por artista</h2>${tabla(d.regalias, [{ t: 'Artista', k: 'nombre_artistico' }, { t: '%', k: 'porcentaje_regalia', num: true }, { t: 'Cobrado (Bs)', k: 'total_cobrado_bs', f: bs, num: true }])}</div>
    </div>
    <h2>Cierres mensuales</h2>${tabla(d.cierres, [{ t: 'Mes', k: 'periodo' }, { t: 'Suscriptores', k: 'total_suscriptores_activos', num: true }, { t: 'Ingresos (Bs)', k: 'ingresos_totales', f: bs, num: true }, { t: 'Regalías (Bs)', k: 'total_regalias', f: bs, num: true }])}
    <h2>Pagos recientes</h2>${tabla(d.pagos_recientes, [{ t: 'Usuario', k: 'usuario' }, { t: 'Comprobante', k: 'nro_comprobante' }, { t: 'Fecha', k: 'fecha_pago', f: fecha }, { t: 'Método', k: 'metodo_pago' }, { t: 'Monto', k: 'monto', f: bs, num: true }, { t: 'Estado', k: 'estado' }])}
    <h2>Usuarios</h2>${tabla(d.usuarios, [{ t: 'Id', k: 'id_usuario' }, { t: 'Nombre', html: (u) => e(u.nombre + ' ' + u.apellido) }, { t: 'Correo', k: 'email' }, { t: 'País', k: 'pais' }, { t: 'Cuenta', k: 'tipo_cuenta' }, { t: 'Roles', k: 'roles', f: (r) => r.join(', ') }])}`;
  const cobro = async (aprobado) => {
    const id = $('#cobro-u').value; if (!id) return;
    try { const r = await api('/admin/cobro', { body: { id_usuario: Number(id), aprobado } }); aviso(aprobado ? 'Cobro aprobado.' : `Pago fallido: ${r.usuario.nombre} ahora es ${r.usuario.tipo_cuenta} (lo hizo el trigger).`, aprobado ? 'exito' : 'error'); pantallaAdmin(); }
    catch (err) { aviso(err.message, 'error'); }
  };
  $('#cobro-ok').onclick = () => cobro(true);
  $('#cobro-mal').onclick = () => cobro(false);
  $('#cierre').onclick = async () => { try { await api('/admin/cierre', { body: { periodo: $('#cierre-mes').value } }); aviso('Cierre ejecutado.'); pantallaAdmin(); } catch (err) { aviso(err.message, 'error'); } };
  $('#art').onclick = async () => {
    try {
      await api('/admin/artista', { body: { id_usuario: Number($('#art-u').value), nombre_artistico: $('#art-nombre').value, banco: $('#art-banco').value, nro_cuenta: $('#art-cuenta').value, porcentaje: Number($('#art-pct').value) } });
      aviso('Ahora es artista (mismo id de usuario).'); pantallaAdmin();
    } catch (err) { aviso(err.message, 'error'); }
  };
  $$('[data-disp]').forEach((b) => b.onclick = async () => { await api('/admin/dispositivo/' + b.dataset.disp, { body: { bloqueado: b.dataset.b === '1' } }); aviso(b.dataset.b === '1' ? 'Dispositivo bloqueado: no se pueden crear cuentas desde él.' : 'Dispositivo desbloqueado.'); pantallaAdmin(); });
}

async function adminDw(caja) {
  const d = await api('/admin/dw');
  const ult = d.rentabilidad[d.rentabilidad.length - 1];
  const ch = d.churn[d.churn.length - 1];
  const c = d.capas;
  caja.innerHTML = `
    <div class="fila espacio"><p class="tenue" style="margin:0">Arquitectura medallón: oltp → bronce (crudo) → plata (limpio) → oro (negocio).</p>
      <button id="etl">Ejecutar ETL (CALL oro.sp_ejecutar_etl)</button></div>
    <div class="capas" style="margin-top:14px">
      <div class="capa bronce"><div class="titulo">Bronce</div>${num(c.bronce_usuarios)} usuarios · ${num(c.bronce_pagos)} pagos<br><small>copia exacta de 11 tablas</small></div>
      <div class="capa plata"><div class="titulo">Plata</div>${num(c.plata_usuarios)} usuarios · ${num(c.plata_pagos)} pagos<br><small>nombres, emails y teléfonos limpios</small></div>
      <div class="capa oro"><div class="titulo">Oro</div>${num(c.oro_usuarios)} usuarios · ${num(c.oro_pagos)} pagos · ${num(c.oro_regalias)} regalías · ${num(c.oro_cambios)} cambios<br><small>5 dimensiones, 3 hechos, 6 vistas KPI</small></div>
    </div>
    <h2>Indicadores ${ult ? '· ' + e(ult.nombre_mes) + ' ' + e(ult.anio) : ''}</h2>
    <div class="kpis">
      <div class="tarjeta kpi"><div class="valor">Bs ${bs(ult?.ingresos_brutos_bs)}</div><div class="nombre">ingresos brutos</div></div>
      <div class="tarjeta kpi"><div class="valor">Bs ${bs(ult?.total_regalias_artistas_bs)}</div><div class="nombre">regalías a artistas</div></div>
      <div class="tarjeta kpi"><div class="valor ok">${e(ult?.margen_ganancia_pct ?? '—')} %</div><div class="nombre">margen</div></div>
      <div class="tarjeta kpi"><div class="valor mal">${e(ch?.churn_pct ?? '—')} %</div><div class="nombre">churn (${e(ch?.nombre_mes ?? '')})</div></div>
    </div>
    <div class="rejilla-2">
      <div><h2>Rentabilidad mensual</h2>${tabla(d.rentabilidad, [{ t: 'Mes', html: (r) => e(r.nombre_mes + ' ' + r.anio) }, { t: 'Ingresos', k: 'ingresos_brutos_bs', f: bs, num: true }, { t: 'Regalías', k: 'total_regalias_artistas_bs', f: bs, num: true }, { t: 'Utilidad', k: 'utilidad_neta_ajmusic_bs', f: bs, num: true }, { t: 'Margen %', k: 'margen_ganancia_pct', num: true }])}</div>
      <div><h2>Churn mensual</h2>${tabla(d.churn, [{ t: 'Mes', html: (r) => e(r.nombre_mes + ' ' + r.anio) }, { t: 'Pagaron', k: 'suscriptores_que_pagaron', num: true }, { t: 'Bajas a Free', k: 'bajas_a_free', num: true }, { t: 'Churn %', k: 'churn_pct', num: true }])}</div>
      <div><h2>Usuarios por país</h2>${barras(d.paises, 'pais', 'usuarios')}<p class="tenue" style="font-size:13px">${d.paises.map((p) => `${e(p.pais)}: pagan ${p.usuarios_que_pagan} de ${p.usuarios}`).join(' · ')}</p></div>
      <div><h2>Métodos de pago</h2>${tabla(d.metodos, [{ t: 'Método', k: 'metodo_pago' }, { t: 'Intentos', k: 'intentos', num: true }, { t: 'Fallidos', k: 'fallidos', num: true }, { t: 'Fallo %', k: 'tasa_fallo_pct', num: true }, { t: 'Ingresos', k: 'ingresos_bs', f: bs, num: true }])}</div>
    </div>
    <h2>Bitácora del ETL</h2>${tabla(d.log, [{ t: 'Fecha', k: 'fecha_ejecucion', f: fecha }, { t: 'Capa', k: 'capa' }, { t: 'Proceso', k: 'proceso' }, { t: 'Registros', k: 'registros_procesados', num: true }, { t: 'Observación', k: 'observacion' }])}`;
  $('#etl').onclick = async () => {
    $('#etl').disabled = true;
    try { const r = await api('/admin/etl', { body: {} }); aviso('ETL terminado en ' + r.milisegundos + ' ms.'); pantallaAdmin(); }
    catch (err) { aviso(err.message, 'error'); $('#etl').disabled = false; }
  };
}

async function adminNosql(caja) {
  const d = await api('/admin/nosql');
  const horas = Array.from({ length: 24 }, (_, h) => d.porHora.find((x) => x._id === h)?.plays || 0);
  const maxH = Math.max(...horas, 1);
  caja.innerHTML = `
    <div class="kpis">
      <div class="tarjeta kpi"><div class="valor">${num(d.totales.catalogo)}</div><div class="nombre">documentos en catalogo</div></div>
      <div class="tarjeta kpi"><div class="valor">${num(d.totales.playlists)}</div><div class="nombre">playlists</div></div>
      <div class="tarjeta kpi"><div class="valor">${num(d.totales.eventos)}</div><div class="nombre">eventos de actividad</div></div>
    </div>
    <div class="rejilla-2">
      <div><h2>Reproducciones por género</h2>${barras(d.porFamilia, 'nombre', 'plays')}</div>
      <div><h2>Tasa de saltos por género</h2>${barras(d.porFamilia, 'nombre', 'tasa_skip', (v) => v + ' %')}</div>
      <div><h2>Géneros más rentables ${d.periodo_rentable ? '(' + e(d.periodo_rentable) + ')' : ''}</h2>
        <p class="tenue" style="font-size:13px;margin-top:0">Ingreso del último cierre (PostgreSQL) repartido según lo que escuchan los usuarios Premium (MongoDB).</p>
        ${barras(d.rentables, 'familia', 'ingreso_atribuido_bs', (v) => 'Bs ' + bs(v))}</div>
      <div><h2>Lo más escuchado</h2>${tabla(d.topCanciones, [{ t: 'Título', k: 'titulo' }, { t: 'Reproducciones', k: 'plays', num: true }, { t: 'Minutos', k: 'minutos', num: true }])}</div>
      <div><h2>Lo que más buscan</h2>${barras(d.busquedas, '_id', 'veces')}</div>
      <div><h2>Horas pico (hora de Bolivia)</h2><div class="horas">${horas.map((v, h) => `<div title="${h}:00 · ${v} reproducciones" style="height:${(100 * v / maxH).toFixed(0)}%"></div>`).join('')}</div>
        <div class="horas-ejes"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>23 h</span></div></div>
    </div>
    <h2>Esquema flexible: dos documentos de la misma colección</h2>
    <div class="rejilla-2">${d.ejemplos.map((x) => `<pre class="json">${e(JSON.stringify(x, null, 2))}</pre>`).join('')}</div>`;
}

const ACCIONES = {
  'Fans del folklore': 'Playlist “Previa del finde” cada viernes y avisos de festivales (Gran Poder, Carnaval de Oruro).',
  'Descubridores de indie': 'Son los que más dan “me gusta”: estrenos cada lunes y ofrecerles el plan Estudiante.',
  'Fiesteros urbanos': 'Son los que más saltan: mezclas continuas de noche y ofrecer Premium (saltos sin límite).',
  'Rockeros': 'Anunciar conciertos de bandas locales y sesiones en vivo.',
  'Amantes de lo acústico': 'Sesiones acústicas en vivo y playlists para estudiar.',
  'Oyentes de podcasts': 'Más episodios y recomendaciones de podcasts nuevos.',
  'Oyentes casuales': 'Playlists populares generales para engancharlos.',
};
async function adminSegmentos(caja) {
  const k = Number(sessionStorage.getItem('k') || 4);
  const d = await api('/admin/segmentos?k=' + k);
  caja.innerHTML = `
    <div class="fila espacio"><p class="tenue" style="margin:0">K-means sobre ${d.usuarios_analizados} oyentes (atributos normalizados, como SimpleKMeans de Weka). SSE = ${e(d.sse)}</p>
      <div class="fila"><label class="fila" style="flex-direction:row">k = <select id="k">${[2, 3, 4, 5, 6].map((n) => `<option ${n === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <a href="/api/admin/weka.arff?token=${e(sesion.token)}"><button class="secundario">Descargar ARFF para Weka</button></a></div></div>
    <div class="rejilla-2" style="margin-top:16px">${d.grupos.map((g) => {
      const base = Object.keys(ACCIONES).find((a) => g.etiqueta.startsWith(a));
      const c = g.centro;
      return `<div class="tarjeta segmento"><div class="fila espacio"><h3>Grupo ${g.numero}: ${e(g.etiqueta)}</h3><span class="etiqueta">${g.usuarios.length} oyentes</span></div>
        ${barras([
          { n: 'Folklore', v: c.pct_folklore }, { n: 'Indie y pop', v: c.pct_indie_pop }, { n: 'Acústico', v: c.pct_acustico },
          { n: 'Rock', v: c.pct_rock }, { n: 'Urbano', v: c.pct_urbano }, { n: 'Podcasts', v: c.pct_podcast },
        ], 'n', 'v', (v) => Math.round(v * 100) + ' %')}
        <p class="tenue" style="font-size:13px">Saltos ${Math.round(c.tasa_skip * 100)} % · fin de semana ${Math.round(c.pct_fin_semana * 100)} % · de noche ${Math.round(c.pct_noche * 100)} % · likes ${Math.round(c.likes_por_play * 100)} por cada 100</p>
        <p><b>Decisión:</b> ${e(ACCIONES[base] || '')}</p>
        <p class="tenue" style="font-size:12px;margin-bottom:0">${e(g.nombres.join(', '))}</p></div>`;
    }).join('')}</div>`;
  $('#k').onchange = () => { sessionStorage.setItem('k', $('#k').value); pantallaAdmin(); };
}

// ---------- Ayuda y soporte ----------
const PREGUNTAS = [
  ['Cuenta y acceso', '¿Olvidé mi contraseña, qué hago?', 'Envíe un reporte desde el formulario de esta página con el tema «Cuenta y acceso» y el correo de su cuenta. Soporte le responde a ese correo.'],
  ['Cuenta y acceso', '¿Por qué no puedo crear otra cuenta desde mi celular?', 'Cada dispositivo admite hasta 2 cuentas y cada número de celular un solo perfil. Así se evitan las cuentas falsas.'],
  ['Cuenta y acceso', '¿Por qué me devuelve al inicio de sesión?', 'Su sesión venció (por ejemplo, porque el servidor se reinició). Vuelva a entrar con su correo y contraseña.'],
  ['Pagos y suscripción', '¿Cómo me paso a Premium?', 'En Mi cuenta → Planes elija el método de pago (QR, tarjeta o transferencia) y pulse Suscribirme. El cambio es inmediato.'],
  ['Pagos y suscripción', '¿Por qué mi cuenta volvió a Free?', 'El cobro de la renovación falló. Su cuenta y sus playlists se mantienen; revise Mi cuenta → Historial y vuelva a suscribirse.'],
  ['Reproducción y letras', '¿Por qué no suena la música?', 'Revise el volumen del equipo y el del reproductor. Si dice «sin audio · simulado», ese contenido (por ejemplo, un podcast) no tiene archivo de audio.'],
  ['Reproducción y letras', '¿Por qué no veo la letra?', 'La letra sincronizada es de Premium. Con Free el panel derecho la muestra con candado.'],
  ['Reproducción y letras', '¿Por qué no puedo saltar más canciones?', 'Con Free puede saltar 6 canciones por hora. Espere un rato o pásese a Premium para saltar sin límite.'],
  ['Playlists', '¿Por qué no puedo crear otra playlist?', 'Con Free puede tener hasta 3 playlists. Elimine una o pásese a Premium.'],
  ['Artistas y regalías', '¿Cómo se calcula lo que cobra un artista?', 'Ingresos del mes × su porcentaje de contrato. Ejemplo: 80 Bs × 5 % = 4 Bs. Se calcula en el cierre mensual.'],
  ['Artistas y regalías', '¿Cómo me vuelvo artista?', 'El administrador convierte una cuenta de oyente en artista con su contrato de regalías. Envíe un reporte con el tema «Artistas y regalías».'],
];
const PROBLEMAS = [
  ['La página tarda casi un minuto en abrir', 'El servidor gratis se apaga tras 15 minutos sin uso. Espere y recargue; luego responde normal.'],
  ['«Correo o contraseña incorrectos»', 'Revise mayúsculas y espacios. Las cuentas de demostración usan demo123.'],
  ['En el inicio dice «sin conexión»', 'Una base de datos no responde. Espere un minuto y recargue; si sigue, repórtelo.'],
  ['No aparece el menú de artista o de administración', 'Su cuenta no tiene ese perfil.'],
  ['La letra no avanza', 'Pulse ❚❚ y ▶ de nuevo, o recargue la página con Ctrl + F5.'],
];
const PERMISOS = [
  ['Escuchar y buscar', 'Sí', 'Sí', 'Sí', 'Sí'],
  ['Saltar canciones', '6 por hora', 'Sin límite', 'Según su plan', 'Según su plan'],
  ['Playlists', 'Hasta 3', 'Sin límite', 'Según su plan', 'Según su plan'],
  ['Letra sincronizada', 'No', 'Sí', 'Según su plan', 'Según su plan'],
  ['Publicar contenido y ver regalías', 'No', 'No', 'Sí', 'No'],
  ['Cobros, cierres, dispositivos, ETL, indicadores y soporte', 'No', 'No', 'No', 'Sí'],
];

async function pantallaAyuda() {
  const temas = await fetch('/api/soporte/temas').then((r) => r.json()).catch(() => ['Otro']);
  const perfil = !sesion.token ? -1 : tiene('Administrador') ? 3 : tiene('Artista') ? 2 : esPremium() ? 1 : 0;
  vista.innerHTML = `
    ${sesion.token ? '' : '<p><a href="#/login">← Volver a iniciar sesión</a></p>'}
    <h1>Ayuda</h1>
    <p class="tenue">Respuestas rápidas, qué puede hacer cada perfil y cómo contactar a soporte.</p>
    <input id="ayuda-buscar" placeholder="Buscar en la ayuda: contraseña, letra, playlist, pago…" style="width:100%;max-width:560px">

    <h2>Preguntas frecuentes</h2>
    <div id="faq" class="faq">${PREGUNTAS.map(([t, p, r]) => `<details data-texto="${e((t + ' ' + p + ' ' + r).toLowerCase())}"><summary><span class="etiqueta">${e(t)}</span> ${e(p)}</summary><p>${e(r)}</p></details>`).join('')}</div>
    <p id="faq-vacio" class="tenue" hidden>No encontramos esa pregunta. Use el formulario de abajo y le respondemos.</p>

    <h2>Problemas comunes</h2>
    <div class="tabla"><table><tr><th>Problema</th><th>Qué hacer</th></tr>
      ${PROBLEMAS.map(([a, b]) => `<tr data-texto="${e((a + ' ' + b).toLowerCase())}"><td>${e(a)}</td><td>${e(b)}</td></tr>`).join('')}</table></div>

    <h2>Qué puede hacer cada perfil</h2>
    ${perfil >= 0 ? '<p class="tenue">Su perfil está resaltado.</p>' : ''}
    <div class="tabla"><table class="permisos"><tr><th>Acción</th>${['Free', 'Premium', 'Artista', 'Administrador'].map((x, i) => `<th class="${i === perfil ? 'mio' : ''}">${x}</th>`).join('')}</tr>
      ${PERMISOS.map((f) => `<tr><td>${e(f[0])}</td>${f.slice(1).map((v, i) => `<td class="${i === perfil ? 'mio' : ''}">${e(v)}</td>`).join('')}</tr>`).join('')}</table></div>

    <div class="dos-col" style="margin-top:28px">
      <div class="tarjeta">
        <h3>Contacto de soporte</h3>
        <div class="creditos" style="gap:8px">
          <div><span>Correo:</span> <a href="mailto:soporte@ajmusic.bo">soporte@ajmusic.bo</a></div>
          <div><span>Horario:</span> lunes a viernes, 9:00 a 18:00 (hora de Bolivia)</div>
          <div><span>Responsables:</span> Joseph Cortez Chura y Alan Ticona Ramos</div>
          <div><span>Errores del sistema:</span> <a href="https://github.com/JosephCortez15/A-J-Music/issues" target="_blank" rel="noopener">GitHub → Issues</a></div>
        </div>
      </div>
      <div class="tarjeta">
        <h3>Reportar un problema</h3>
        <form id="f-soporte" class="formulario">
          <label>Tema<select name="tema">${temas.map((t) => `<option>${e(t)}</option>`).join('')}</select></label>
          <label>Correo para responderle<input name="email" type="email" ${sesion.usuario?.email ? `value="${e(sesion.usuario.email)}"` : ''} required></label>
          <label>¿Qué pasó?<textarea name="mensaje" required minlength="10" placeholder="Ejemplo: al pulsar Suscribirme con QR aparece un error"></textarea></label>
          <button>Enviar reporte</button>
        </form>
        <div id="soporte-ok"></div>
      </div>
    </div>`;
  $('#ayuda-buscar').oninput = (ev) => {
    const q = ev.target.value.trim().toLowerCase();
    let visibles = 0;
    $$('#faq details').forEach((d) => { const ok = !q || d.dataset.texto.includes(q); d.hidden = !ok; d.open = !!q && ok; visibles += ok; });
    $$('tr[data-texto]').forEach((tr) => { tr.hidden = !!q && !tr.dataset.texto.includes(q); });
    $('#faq-vacio').hidden = visibles > 0;
  };
  $('#f-soporte').onsubmit = async (ev) => {
    ev.preventDefault();
    const datos = Object.fromEntries(new FormData(ev.target));
    try {
      const r = await api('/soporte', { body: datos });
      ev.target.reset();
      if (sesion.usuario?.email) ev.target.email.value = sesion.usuario.email;
      $('#soporte-ok').innerHTML = `<p class="etiqueta ok" style="margin-top:12px">Reporte enviado · número ${e(r.ticket)}</p><p class="tenue" style="font-size:13px">Guárdelo por si necesita consultar su caso.</p>`;
    } catch (err) { aviso(err.message, 'error'); }
  };
}

async function adminSoporte(caja) {
  const d = await api('/admin/soporte');
  const abiertos = d.tickets.filter((t) => t.estado === 'Abierto').length;
  caja.innerHTML = `
    <p class="tenue">Reportes enviados desde la pantalla Ayuda. Se guardan en MongoDB, colección <code>soporte</code> (un documento por reporte).</p>
    <div class="kpis">
      <div class="tarjeta kpi"><div class="valor">${num(d.tickets.length)}</div><div class="nombre">reportes</div></div>
      <div class="tarjeta kpi"><div class="valor">${num(abiertos)}</div><div class="nombre">abiertos</div></div>
      ${d.porTema.slice(0, 2).map((t) => `<div class="tarjeta kpi"><div class="valor">${num(t.total)}</div><div class="nombre">${e(t._id)}</div></div>`).join('')}
    </div>
    ${d.tickets.length ? `<div class="tabla" style="margin-top:16px"><table><tr><th>N.º</th><th>Fecha</th><th>Tema</th><th>Quién</th><th>Mensaje</th><th>Estado</th><th></th></tr>
      ${d.tickets.map((t) => `<tr><td><code>${e(t._id)}</code></td><td>${fecha(t.fecha)}</td><td>${e(t.tema)}</td>
        <td>${t.nombre ? e(t.nombre) + '<br>' : ''}<span class="tenue">${e(t.email)}</span>${t.tipo_cuenta ? ' · ' + e(t.tipo_cuenta) : ''}</td>
        <td style="max-width:340px">${e(t.mensaje)}</td>
        <td><span class="etiqueta ${t.estado === 'Abierto' ? 'mal' : 'ok'}">${e(t.estado)}</span></td>
        <td><button class="chico secundario" data-ticket="${e(t._id)}" data-estado="${t.estado === 'Abierto' ? 'Resuelto' : 'Abierto'}">${t.estado === 'Abierto' ? 'Marcar resuelto' : 'Reabrir'}</button></td></tr>`).join('')}
      </table></div>` : '<p class="tenue">Todavía no hay reportes. Pruebe enviando uno desde Ayuda.</p>'}`;
  $$('[data-ticket]', caja).forEach((b) => b.onclick = async () => {
    try { await api('/admin/soporte/' + encodeURIComponent(b.dataset.ticket) + '/estado', { body: { estado: b.dataset.estado } }); adminSoporte(caja); }
    catch (err) { aviso(err.message, 'error'); }
  });
}

// =====================================================================
//  NAVEGACIÓN
// =====================================================================
function pintarMenu() {
  const conSesion = !!sesion.token;
  $('#menu').hidden = !conSesion;
  if (!conSesion) return;
  $$('#menu [data-rol]').forEach((a) => { a.hidden = !tiene(a.dataset.rol); });
  $('#quien-nombre').textContent = sesion.usuario.nombre + ' ' + sesion.usuario.apellido;
  $('#quien-plan').textContent = sesion.usuario.tipo_cuenta;
  $('#quien-plan').className = 'etiqueta ' + (esPremium() ? 'premium' : '');
}

const rutas = {
  login: pantallaLogin, registro: pantallaRegistro, explorar: pantallaExplorar, 'para-ti': pantallaParaTi,
  playlists: pantallaPlaylists, cuenta: pantallaCuenta, artista: pantallaArtista, admin: pantallaAdmin, ayuda: pantallaAyuda,
};
function navegar() {
  let r = location.hash.replace('#/', '') || 'explorar';
  if (!sesion.token && !['login', 'registro', 'ayuda'].includes(r)) r = 'login';
  if (sesion.token && ['login', 'registro'].includes(r)) r = 'explorar';
  if (r === 'admin' && !tiene('Administrador')) r = 'explorar';
  if (r === 'artista' && !tiene('Artista')) r = 'explorar';
  pintarMenu();
  $$('#menu nav a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === r));
  (rutas[r] || pantallaExplorar)();
}
$('#salir').onclick = async () => {
  await terminar(false); $('#reproductor').hidden = true; cerrarPanel();   // guardar lo escuchado antes de salir
  try { await api('/logout', { body: {} }); } catch { /* nada */ }
  sesion = { token: null, usuario: null }; guardarSesion(); location.hash = '#/login';
};
window.addEventListener('hashchange', navegar);
// Al abrir, refrescar los datos del usuario (por si cambió su plan)
(async () => {
  if (sesion.token) { try { sesion.usuario = await api('/me'); guardarSesion(); } catch { /* sesión vencida */ } }
  navegar();
})();
