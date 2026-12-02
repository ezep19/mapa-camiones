/* Mapa para camiones — lógica de la página (motor MapLibre desde la v45; la versión vieja con Leaflet está en
   js/mapa.js y viejo.html, y se usa sola si el teléfono no tiene WebGL).
   Secciones:
   1. Configuración de capas y colores
   2. Mapa base
   3. Medidas del camión (guardar, leer, formulario)
   4. ¿Pasa o no pasa? (evaluación de cada restricción)
   5. Carga de datos (datos/zonas.json y un .geojson por zona)
   6. Dibujo de cada restricción (color y forma)
   7. Cartel al tocar
   8. Panel para prender y apagar capas
   9. Mi ubicación (punto azul)
   10. Utilidades
*/
'use strict';
var VERSION_APP = 130;   // se muestra abajo en "Qué mostrar" (para saber si el celular tiene la última)

// ===== 1. Configuración de capas y colores =====
// forma: 'linea', 'punteada' o 'punto' (los puntos se dibujan como círculo)
var CAPAS = [
  { id: 'altura',              nombre: 'Altura máxima',                            forma: 'linea' },
  { id: 'peso',                nombre: 'Peso máximo',                              forma: 'linea' },
  { id: 'largo',               nombre: 'Largo máximo',                             forma: 'linea' },
  { id: 'prohibido',           nombre: 'Prohibido camiones',                       forma: 'linea' },
  { id: 'verificar',           nombre: 'Túnel o paso bajo sin altura (verificar)', forma: 'punteada' },
  { id: 'verificar_autopista', nombre: 'Paso bajo autopista sin altura (verificar)', forma: 'punteada' },
  { id: 'ancho',               nombre: 'Ancho máximo o calle angosta',             forma: 'linea' },
  { id: 'barrera',             nombre: 'Pilotes, bloques o portones en la calle',  forma: 'punto' },
  { id: 'obra',                nombre: 'Calle en obra (verificar)',                forma: 'punteada' },
  { id: 'corte',               nombre: 'Cortes y obras EN VIVO',                    forma: 'linea' },
  { id: 'sin_salida',          nombre: 'Calle sin salida',                         forma: 'punto' }
];
var CAPA_POR_ID = {};
CAPAS.forEach(function (c) { CAPA_POR_ID[c.id] = c; });

// El color dice si TU camión pasa
var COLORES = {
  no: '#d50000',        // rojo fuerte: no pasás
  si: '#8a8f98',        // gris suave: pasás
  sin_dato: '#f2b705',  // amarillo: no hay dato, verificar
  aviso: '#7b3fa0'      // violeta: calle sin salida
};
// Lugares útiles (los baja scripts/descargar_lugares.py). Se ven solo de cerca.
var LUGARES = [
  { id: 'gomeria',         nombre: 'Gomerías', uno: 'Gomería',                        icono: '🛞' },
  { id: 'taller',          nombre: 'Talleres para camiones', uno: 'Taller para camiones',          icono: '🔧' },
  { id: 'combustible',     nombre: 'Estaciones de servicio', uno: 'Estación de servicio',          icono: '⛽' },
  { id: 'parador',         nombre: 'Paradores', uno: 'Parador',                       icono: '🍴' },
  { id: 'estacionamiento', nombre: 'Estacionamiento para camiones', uno: 'Estacionamiento para camiones',   icono: '🅿️' },
  { id: 'ducha',           nombre: 'Duchas', uno: 'Duchas',                          icono: '🚿' },
  { id: 'balanza',         nombre: 'Balanzas', uno: 'Balanza',                        icono: '⚖️' }
];
var LUGAR_POR_ID = {};
LUGARES.forEach(function (l) { LUGAR_POR_ID[l.id] = l; });
var ZOOM_LUGARES = 13;   // desde acá se ven TODOS los lugares
// Pedido del chofer (20/11/2026, parado en una gomería de la ruta 2): "que aparezcan sin tener que acercar tanto, capaz
// que pasás y no lo ves". Desde este zoom (bastante más lejos) se ven los que entran sin taparse, primero gomerías,
// talleres y paradores; al acercar aparecen los demás.
var ZOOM_LUGARES_LEJOS = 9.5;

// Qué medida del camión se compara con cada capa
var MEDIDA_DE_CAPA = { altura: 'altura', peso: 'peso', largo: 'largo', ancho: 'ancho' };
var ANCHO_CAMION = 2.6;   // ancho legal máximo; el formulario no lo pide (casi todos los camiones miden eso)
function medidaCamion(m) { return m === 'ancho' ? (camion && camion.ancho) || ANCHO_CAMION : camion[m]; }
// Rangos aceptados en el formulario (los mismos que usa el script de descarga)
var RANGOS = {
  altura: { min: 1.5, max: 6,   unidad: 'm', nombre: 'La altura' },
  peso:   { min: 1,   max: 100, unidad: 't', nombre: 'El peso' },
  largo:  { min: 3,   max: 40,  unidad: 'm', nombre: 'El largo' }
};

var CENTRO_INICIAL = [-34.6118, -58.4173];   // Ciudad de Buenos Aires
var ZOOM_INICIAL = 12;
var CLAVE_CAPAS = 'mapa-camiones:capas-apagadas';
var CLAVE_CAMION = 'mapa-camiones:camion';
var CLAVE_VISTA = 'mapa-camiones:vista';   // dónde estaba mirando el mapa la última vez
var CLAVE_LUGARES = 'mapa-camiones:lugares-prendidos';

// ===== 2. Mapa (MapLibre) =====
// Todo el mapa (fondo, restricciones, ruta, íconos) lo dibuja MapLibre con la placa de video del teléfono, como
// Google Maps: se mueve, acerca y gira suave. Hasta la v44 era Leaflet, que redibujaba todo en cada movimiento.
// Leaflet se sigue usando SOLO para cálculos (distancias, rectángulos, las líneas de los datos), sin dibujar nada.
// "mapa" es un intermediario con las mismas funciones que usaba el resto del código (getZoom, setView, on...):
// los zooms del código son los de siempre (13 = barrio); MapLibre usa uno menos (sus cuadros son de 512 px).
if (!window.maplibregl) { location.replace('viejo.html'); throw new Error('MapLibre no cargó'); }
var vista = leerGuardado(CLAVE_VISTA);
if (!vista || typeof vista.lat !== 'number' || typeof vista.lng !== 'number' ||
    Math.abs(vista.lat) > 90 || Math.abs(vista.lng) > 180 || typeof vista.zoom !== 'number') vista = null;
var inicioMapa = vista ? [vista.lat, vista.lng] : CENTRO_INICIAL;
var zoomInicio = vista ? Math.min(Math.max(vista.zoom, 4), 19) : ZOOM_INICIAL;

var ESTILO_FONDO = 'https://tiles.openfreemap.org/styles/liberty';
var ESTILO_VACIO = { version: 8, sources: {}, layers: [{ id: 'vacio', type: 'background', paint: { 'background-color': '#f2efe9' } }] };
// si el mapa vectorial no llega (sin señal y sin nada guardado, o el servidor caído): el mapa común de OpenStreetMap
var ESTILO_RESPALDO = { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
  tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap' } }, layers: [{ id: 'osm', type: 'raster', source: 'osm' }] };

var gl = new maplibregl.Map({
  container: 'mapa', style: ESTILO_VACIO,
  center: [inicioMapa[1], inicioMapa[0]], zoom: zoomInicio - 1, minZoom: 3, maxZoom: 18,
  maxPitch: 72, pitchWithRotate: false, touchPitch: false, dragRotate: true,
  attributionControl: false, fadeDuration: 0,
  // pantallas de 3x: se dibuja a 2x (casi igual de nítido y mucho menos trabajo para el teléfono)
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2)
});
gl.touchZoomRotate.enable();   // dos dedos: acercar y girar (lo de MapLibre, como Google Maps)
// Si cambia el tamaño de la pantalla (la barra del iPhone que aparece y desaparece, girar el teléfono), el mapa se
// acomoda (MapLibre lo hace solo, pero en algunos casos quedaba una franja vacía abajo)
(function () {
  var t = null;
  function acomodar() { clearTimeout(t); t = setTimeout(function () { gl.resize(); }, 60); }
  window.addEventListener('resize', acomodar);
  window.addEventListener('orientationchange', acomodar);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', acomodar);
})();
var PUEDE_GIRAR = true;
var fondo = { tipo: null };

function estiloLiviano(est) {
  // edificios planos (sin 3D, que pesa mucho en el celular). v117: los negocios "chicos" (poi_r20: comida rápida, farmacias...)
  // vuelven: se ven recién bien de cerca (zoom 17) y se pueden tocar para ir ("ponele un Mac")
  est.layers = est.layers.filter(function (l) { return l.id !== 'building-3d'; });
  est.layers.forEach(function (l) {
    // v99: los escudos de ruta ("RN9") salían cada pocos metros sobre la ruta (con el mapa inclinado, uno arriba del otro)
    if (/shield/.test(l.id) && l.layout) { l.layout['symbol-spacing'] = 700; l.layout['icon-padding'] = 20; }
    if (l.id === 'building') delete l.maxzoom;
    // calles en blanco y autopistas en gris azulado (como Google Maps): el amarillo y el naranja del estilo original
    // se confundían con lo amarillo ("verificar") y lo rojo del camión
    if (l.type !== 'line' || !l.paint || !l.paint['line-color'] || !/^(road|bridge|tunnel)_/.test(l.id)) return;
    var auto = /motorway/.test(l.id), borde = /casing/.test(l.id);
    var c = JSON.stringify(l.paint['line-color']);
    if (auto && /#fc8|#ffdaa6|hsl\(26/.test(c)) l.paint['line-color'] = '#d9e2ec';
    else if (borde && /#e9ac77/.test(c)) l.paint['line-color'] = auto ? '#a7b4c2' : '#cdc9c3';
    else if (/#fea|#fff4c6/.test(c)) l.paint['line-color'] = '#ffffff';
    // v93: rutas nacionales y provinciales más marcadas (en el campo, la RN 9 casi no se veía: blanca y finita sobre el
    // fondo claro). Borde gris azulado y más ancho desde lejos
    if (/trunk_primary/.test(l.id)) {
      if (borde) {
        l.paint['line-color'] = '#77859a';
        l.paint['line-width'] = ['interpolate', ['exponential', 1.2], ['zoom'], 4, 1, 6, 2, 8, 3.2, 10, 4.5, 13, 7, 16, 13, 20, 24];
      } else {
        l.paint['line-width'] = ['interpolate', ['exponential', 1.2], ['zoom'], 4, 0.3, 6, 0.9, 8, 1.8, 10, 2.8, 13, 4.8, 16, 9.5, 20, 19];
      }
    }
  });
  return est;
}
// v79: el estilo "dark" de OpenFreeMap es casi negro: calles gris oscuro sobre negro y nombres que casi no se leen.
// Se pasa a tonos gris azulado (como Google Maps de noche): calles claras, nombres legibles, sin amarillos ni rojos
// (esos colores son del camión).
var COLORES_NOCHE = {
  background: '#1b2330', water: '#0e1626', waterway: '#0e1626', landuse_residential: '#1f2836',
  landcover_wood: '#1c2a26', landuse_park: '#1c2a26', building: '#262f3d', aeroway_area: '#222b38',
  highway_path: '#2f3947', highway_minor: '#3c4758', road_pier: '#3c4758',
  highway_major_casing: '#242c39', highway_major_inner: '#4d5a6e', highway_major_subtle: '#4d5a6e',
  highway_motorway_casing: '#242c39', highway_motorway_inner: '#64748c', highway_motorway_subtle: '#64748c',
  railway: '#3a4250', railway_minor: '#3a4250', railway_transit: '#3a4250'
};
function estiloNoche(est) {
  est.layers.forEach(function (l) {
    var p = l.paint = l.paint || {}, c = COLORES_NOCHE[l.id.replace(/-/g, '_')];
    if (l.type === 'background' && c) p['background-color'] = c;
    else if (l.type === 'fill' && c) p['fill-color'] = c;
    else if (l.type === 'line' && c) p['line-color'] = c;
    else if (l.type === 'line' && /dashline/.test(l.id)) p['line-color'] = COLORES_NOCHE.background;
    else if (l.type === 'symbol' && l.layout && l.layout['text-field']) {
      if (/^highway_name/.test(l.id)) { p['text-color'] = '#c2cbd8'; p['text-halo-color'] = '#1b2330'; p['text-halo-width'] = 1.5; }
      else if (/^place_/.test(l.id)) { p['text-color'] = '#d3dae4'; p['text-halo-color'] = 'rgba(15,20,28,0.9)'; p['text-halo-width'] = 1.5; }
      else if (l.id === 'water_name') { p['text-color'] = '#7f95b3'; p['text-halo-color'] = '#0e1626'; }
    }
  });
  return est;
}
// v118: copia las capas de negocios (source-layer 'poi') del mapa claro al oscuro, con letras claras
function sumarNegociosDeNoche(est, claro) {
  if (est.layers.some(function (l) { return l['source-layer'] === 'poi'; })) return est;
  var pois = claro.layers.filter(function (l) { return l['source-layer'] === 'poi'; }).map(function (l) {
    var n = JSON.parse(JSON.stringify(l));
    n.paint = n.paint || {};
    n.paint['text-color'] = l.id === 'poi_transit' ? '#8fb4d9' : '#b8c3d1';
    n.paint['text-halo-color'] = '#141b26';
    n.paint['text-halo-width'] = 1.2;
    n.paint['icon-opacity'] = 0.9;
    return n;
  });
  var antes = est.layers.findIndex(function (l) { return /^highway_name|^place_/.test(l.id); });
  if (antes < 0) antes = est.layers.length;
  est.layers.splice.apply(est.layers, [antes, 0].concat(pois));
  return est;
}
// --- Mapa de noche (v75): de noche el mapa oscuro de OpenFreeMap (no encandila manejando), como Google Maps y Waze.
// "auto" = según la salida y la puesta del sol donde estás; se puede fijar claro u oscuro en Qué mostrar.
var ESTILO_NOCHE = 'https://tiles.openfreemap.org/styles/dark';
var CLAVE_NOCHE = 'mapa-camiones:noche';
var modoNoche = (function () { try { return JSON.parse(localStorage.getItem(CLAVE_NOCHE)) || 'auto'; } catch (e) { return 'auto'; } })();
// Salida y puesta del sol (minutos del día en hora UTC), fórmula de la NOAA (alcanza con unos minutos de error)
function horasDeSol(lat, lng, d) {
  var dia = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5);
  var g = 2 * Math.PI / 365 * (dia - 1), rad = Math.PI / 180;
  var decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) +
             0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  var eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  var x = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  var ha = Math.acos(Math.max(-1, Math.min(1, x))) / rad;
  var mediodia = 720 - 4 * lng - eqt;
  return { sale: mediodia - 4 * ha, pone: mediodia + 4 * ha };
}
function esDeNoche() {
  if (modoNoche === 'oscuro') return true;
  if (modoNoche === 'claro') return false;
  var c = (typeof ubicacion !== 'undefined' && ubicacion.ultima) || gl.getCenter();
  var lat = c.lat, lng = c.lng != null ? c.lng : c.lon, ahora = new Date();
  var sol = horasDeSol(lat, lng, ahora), m = ahora.getUTCHours() * 60 + ahora.getUTCMinutes();
  // de día: desde 15 minutos antes de que salga el sol hasta 20 minutos después de que se pone
  var desde = ((sol.sale - 15) % 1440 + 1440) % 1440, hasta = ((sol.pone + 20) % 1440 + 1440) % 1440;
  var deDia = desde < hasta ? (m >= desde && m < hasta) : (m >= desde || m < hasta);
  return !deDia;
}
function ponerFondo() {
  var listo = false, oscuro = esDeNoche(), pedido = fondo.pedido = (fondo.pedido || 0) + 1;
  function vigente() { return !listo && pedido === fondo.pedido; }   // si se pidió otro después, este no va
  function respaldo() {
    if (!vigente()) return; listo = true;
    if (fondo.tipo === 'vectorial') return;   // ya había un mapa: queda ese
    fondo.tipo = 'osm'; gl.setStyle(ESTILO_RESPALDO);
  }
  function bajar(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error('estilo ' + r.status); return r.json(); }); }
  var espera = setTimeout(respaldo, 10000);
  // de noche sin señal (el estilo oscuro nunca se guardó): el claro, que sí está guardado
  // v118: el mapa oscuro no trae negocios (McDonald's, farmacias...): se le agregan los del mapa claro (mismos íconos)
  var claro = oscuro ? bajar(ESTILO_FONDO).catch(function () { return null; }) : null;
  bajar(oscuro ? ESTILO_NOCHE : ESTILO_FONDO).catch(function (e) {
    if (!oscuro) throw e;
    oscuro = false;
    fondo.falloNoche = Date.now();   // v124
    return bajar(ESTILO_FONDO);
  }).then(function (est) {
    if (!oscuro || !claro) return est;
    return claro.then(function (c) { return c ? sumarNegociosDeNoche(est, c) : est; });
  }).then(function (est) {
    if (!vigente()) return;
    listo = true;
    clearTimeout(espera);
    fondo.tipo = 'vectorial';
    fondo.oscuro = oscuro;
    document.body.classList.toggle('mapa-noche', oscuro);
    gl.setStyle(oscuro ? estiloNoche(estiloLiviano(est)) : estiloLiviano(est), { diff: false });
  }).catch(function () { clearTimeout(espera); respaldo(); });
}
ponerFondo();
// cada 5 minutos (y al cambiar la opción) se fija si hay que pasar de día a noche o al revés
function revisarNoche() {
  // (si quedó el mapa de respaldo de OSM, se vuelve a probar el vectorial)
  if (fondo.tipo === 'vectorial' && !!fondo.oscuro === esDeNoche()) return;
  // v124: de noche sin señal quedó el mapa claro (el oscuro no se pudo bajar): no recargar todo el mapa cada 5 minutos
  if (fondo.tipo === 'vectorial' && !fondo.oscuro && Date.now() - (fondo.falloNoche || 0) < 20 * 60000 && navigator.onLine === false) return;
  ponerFondo();
}
setInterval(revisarNoche, 5 * 60 * 1000);
gl.on('error', function (ev) { if (window.console) console.warn('Mapa:', ev && ev.error && ev.error.message); });

// --- Íconos (gomerías, controles, reportes): se dibujan una vez en un lienzo y MapLibre los usa como imagen ---
function datosIcono(id) {
  var m;
  if ((m = /^ic-l-(.+)$/.exec(id)) && LUGAR_POR_ID[m[1]]) return [LUGAR_POR_ID[m[1]].icono, '#1565c0', '#ffffff'];
  if ((m = /^ic-r-(\d+)$/.exec(id))) return ['#' + m[1]];
  if ((m = /^ic-c-(.+)$/.exec(id))) return [(CONTROLES[m[1]] || CONTROLES.policial).icono, '#263238', '#eceff1'];
  if (id === 'ic-reporte') return ['📣', '#e65100', '#ffffff'];
  if ((m = /^ic-n-(.+)$/.exec(id))) {   // v123: negocios de Overture
    var t = TIPOS_OV.filter(function (x) { return x[1] === m[1]; })[0] || TIPO_OV_OTRO;
    return [t[2], '#8a94a3', '#ffffff'];
  }
  return null;
}
function dibujarIcono(emoji, borde, relleno) {
  var k = 2, t = 36 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d');
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 4 * k; x.shadowOffsetY = k;
  x.beginPath(); x.arc(t / 2, t / 2, 15 * k, 0, 2 * Math.PI);
  x.fillStyle = relleno; x.fill();
  x.shadowColor = 'transparent';
  x.lineWidth = 2 * k; x.strokeStyle = borde; x.stroke();
  x.font = (17 * k) + 'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(emoji, t / 2, t / 2 + k);
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}
// Cartel de velocidad máxima: círculo blanco con borde rojo y el número (para los radares)
function dibujarLimite(numero) {
  var k = 2, t = 36 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d');
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 4 * k; x.shadowOffsetY = k;
  x.beginPath(); x.arc(t / 2, t / 2, 15 * k, 0, 2 * Math.PI);
  x.fillStyle = '#ffffff'; x.fill();
  x.shadowColor = 'transparent';
  x.lineWidth = 4 * k; x.strokeStyle = '#d50000'; x.beginPath(); x.arc(t / 2, t / 2, 13 * k, 0, 2 * Math.PI); x.stroke();
  x.fillStyle = '#111'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = 'bold ' + ((String(numero).length > 2 ? 11 : 13) * k) + 'px Arial, sans-serif';
  x.fillText(String(numero), t / 2, t / 2 + k);
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}
// v87: cartel de "calle sin salida" (como el de la calle: azul, con la T blanca y la raya roja arriba). Antes eran miles
// de puntos violetas desde zoom 13 que ensuciaban el mapa (pedido del chofer: "algo más prolijo").
function dibujarSinSalida() {
  var k = 2, t = 26 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d');
  function caja(m, r) {
    var a = m, b = t - m;
    x.beginPath(); x.moveTo(a + r, a); x.lineTo(b - r, a); x.quadraticCurveTo(b, a, b, a + r); x.lineTo(b, b - r);
    x.quadraticCurveTo(b, b, b - r, b); x.lineTo(a + r, b); x.quadraticCurveTo(a, b, a, b - r); x.lineTo(a, a + r);
    x.quadraticCurveTo(a, a, a + r, a); x.closePath();
  }
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 3 * k; x.shadowOffsetY = k;
  caja(2 * k, 4 * k); x.fillStyle = '#ffffff'; x.fill();
  x.shadowColor = 'transparent';
  caja(3.5 * k, 3 * k); x.fillStyle = '#1f5fbf'; x.fill();
  x.fillStyle = '#ffffff'; x.fillRect(t / 2 - 2 * k, 10 * k, 4 * k, 11 * k);   // la calle
  x.fillStyle = '#e53935'; x.fillRect(7 * k, 6.5 * k, t - 14 * k, 4 * k);        // el fin
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}
// v95: punta de la flecha del próximo giro (blanca con borde azul, apunta al norte: se gira con icon-rotate)
function dibujarPunta() {
  var k = 2, t = 30 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d');
  x.beginPath(); x.moveTo(t / 2, 3 * k); x.lineTo(t - 4 * k, t - 6 * k); x.lineTo(4 * k, t - 6 * k); x.closePath();
  x.lineJoin = 'round'; x.lineWidth = 5 * k; x.strokeStyle = '#0b3d91'; x.stroke();
  x.fillStyle = '#ffffff'; x.fill();
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}
gl.on('styleimagemissing', function (ev) {
  if (gl.hasImage(ev.id)) return;
  if (ev.id === 'ic-sin-salida') { gl.addImage(ev.id, dibujarSinSalida(), { pixelRatio: 2 }); return; }
  if (ev.id === 'ic-punta') { gl.addImage(ev.id, dibujarPunta(), { pixelRatio: 2 }); return; }
  if (ev.id === 'ic-peaje') { gl.addImage(ev.id, dibujarPeaje(), { pixelRatio: 2 }); return; }
  if (ev.id === 'ic-tren') { gl.addImage(ev.id, dibujarCruzTren(), { pixelRatio: 2 }); return; }
  if (ev.id === 'ic-curva-izq' || ev.id === 'ic-curva-der') { gl.addImage(ev.id, dibujarCurva(ev.id === 'ic-curva-izq' ? 'izquierda' : 'derecha'), { pixelRatio: 2 }); return; }
  var ml = /^ic-letra-([A-Z])-([01])$/.exec(ev.id);
  if (ml) { gl.addImage(ev.id, dibujarLetraRuta(ml[1], ml[2] === '1'), { pixelRatio: 2 }); return; }
  var d = datosIcono(ev.id);
  if (d && d.length === 1) gl.addImage(ev.id, dibujarLimite(d[0].slice(1)), { pixelRatio: 2 });
  else if (d) gl.addImage(ev.id, dibujarIcono(d[0], d[1], d[2]), { pixelRatio: 2 });
  else gl.addImage(ev.id, { width: 1, height: 1, data: new Uint8Array(4) });   // íconos del fondo que no vienen
});

// --- Intermediario "mapa" (mismas funciones que Leaflet, para no cambiar el resto del código) ---
function aLatLng(ll) { return L.latLng(ll.lat, ll.lng); }
var eventosPropios = {};
var menuToque = { timer: null, x: 0, y: 0, ultimo: 0 };
function eventoL(e) { return e._l || (e._l = { latlng: aLatLng(e.lngLat), point: e.point }); }
var mapa = {
  getZoom: function () { return gl.getZoom() + 1; },
  getCenter: function () { return aLatLng(gl.getCenter()); },
  getBounds: function () {
    var b = gl.getBounds();
    return L.latLngBounds([b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]);
  },
  setView: function (ll, zoom, op) {
    ll = L.latLng(ll);
    var o = { center: [ll.lng, ll.lat] };
    if (zoom != null) o.zoom = zoom - 1;
    if (op && op.animate === false) gl.jumpTo(o); else gl.easeTo(Object.assign(o, { duration: 600 }));
    return mapa;
  },
  panTo: function (ll) { ll = L.latLng(ll); gl.easeTo({ center: [ll.lng, ll.lat], duration: 500 }); return mapa; },
  fitBounds: function (lim, op) {
    lim = L.latLngBounds(lim);
    op = op || {};
    var a = op.paddingTopLeft || [30, 30], b = op.paddingBottomRight || [30, 30];
    gl.fitBounds([[lim.getWest(), lim.getSouth()], [lim.getEast(), lim.getNorth()]], {
      padding: { top: a[1], left: a[0], bottom: b[1], right: b[0] }, maxZoom: 16.5, duration: 700, bearing: gl.getBearing()
    });
    return mapa;
  },
  // ángulo como lo usaba el código viejo (positivo = el mapa girado a la derecha); MapLibre lo usa al revés
  getBearing: function () { return -gl.getBearing(); },
  setBearing: function (g) { gl.setBearing(-g); },
  closePopup: function () { cerrarCartel(); },
  on: function (tipo, fn) {
    if (tipo === 'click') {
      gl.on('click', function (e) { if (Date.now() - menuToque.ultimo > 800) fn(eventoL(e)); });
    } else if (tipo === 'contextmenu' || tipo === 'locationfound' || tipo === 'locationerror') {
      (eventosPropios[tipo] = eventosPropios[tipo] || []).push(fn);
    } else gl.on(tipo, fn);
    return mapa;
  },
  fire: function (tipo, e) { (eventosPropios[tipo] || []).forEach(function (fn) { fn(e); }); },
  // ubicación por GPS (como locate de Leaflet: avisa con 'locationfound' / 'locationerror')
  locate: function (op) {
    if (mapa._gps != null) return;
    mapa._gps = navigator.geolocation.watchPosition(function (pos) {
      mapa.fire('locationfound', { latlng: L.latLng(pos.coords.latitude, pos.coords.longitude),
                                   accuracy: pos.coords.accuracy, heading: pos.coords.heading, speed: pos.coords.speed });
    }, function (err) {
      mapa.fire('locationerror', { code: err.code, message: err.message });
    }, { enableHighAccuracy: !!(op && op.enableHighAccuracy), maximumAge: (op && op.maximumAge) || 0, timeout: (op && op.timeout) || 20000 });
  },
  stopLocate: function () {
    if (mapa._gps != null) navigator.geolocation.clearWatch(mapa._gps);
    mapa._gps = null;
  },
  _gps: null
};

// Dedo apretado (o clic derecho en la PC): MapLibre no lo avisa en todos los teléfonos, se cuenta el tiempo acá
function menuEn(lngLat) {
  if (Date.now() - menuToque.ultimo < 1000) return;   // Android avisa dos veces (el nuestro y el del navegador)
  menuToque.ultimo = Date.now();
  mapa.fire('contextmenu', { latlng: aLatLng(lngLat) });
}
function cancelarMenu() { clearTimeout(menuToque.timer); menuToque.timer = null; }
gl.on('touchstart', function (e) {
  cancelarMenu();
  var t = e.originalEvent && e.originalEvent.touches;
  if (!t || t.length !== 1) return;
  menuToque.x = e.point.x; menuToque.y = e.point.y;
  var ll = e.lngLat;
  menuToque.timer = setTimeout(function () { menuToque.timer = null; menuEn(ll); }, 600);
});
gl.on('touchmove', function (e) {
  if (menuToque.timer && Math.hypot(e.point.x - menuToque.x, e.point.y - menuToque.y) > 10) cancelarMenu();
});
gl.on('touchend', cancelarMenu);
gl.on('touchcancel', cancelarMenu);
gl.on('contextmenu', function (e) { cancelarMenu(); menuEn(e.lngLat); });

// --- Carteles (al tocar algo) ---
var cartel = null;
function cerrarCartel() { if (cartel) { var c = cartel; cartel = null; c.remove(); } }
function abrirCartel(latlng, contenido) {
  cerrarCartel();
  latlng = L.latLng(latlng);
  // closeOnClick: false = el cartel lo cierra nuestro manejador de toques (al final del archivo). Si lo cerraba
  // MapLibre solo, en el iPhone el menú del dedo apretado se podía cerrar apenas se levantaba el dedo.
  var c = new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false, offset: 10, closeOnClick: false }).setLngLat([latlng.lng, latlng.lat]);
  if (typeof contenido === 'string') c.setHTML(contenido); else c.setDOMContent(contenido);
  c.on('close', function () { if (cartel === c) cartel = null; if (!cartel) document.body.classList.remove('cartel-abierto'); });
  cartel = c;
  document.body.classList.add('cartel-abierto');   // el velocímetro se hace transparente para no tapar el cartel
  c.addTo(gl);
  // como Leaflet: si el cartel queda tapado arriba (barra de búsqueda) o se sale por abajo, se corre el mapa
  setTimeout(function () {
    if (cartel !== c || !c.getElement()) return;
    var r = c.getElement().getBoundingClientRect(), alto = gl.getContainer().clientHeight, ancho = gl.getContainer().clientWidth;
    var arriba = 76, abajo = 16, costado = 10, dy = 0, dx = 0;
    if (r.bottom > alto - abajo) dy = r.bottom - (alto - abajo);
    if (r.top - dy < arriba) dy = r.top - arriba;
    // en celulares angostos el cartel (300 px) puede salirse por un costado
    if (r.left < costado) dx = r.left - costado;
    else if (r.right > ancho - costado) dx = r.right - (ancho - costado);
    if (Math.abs(dy) > 4 || Math.abs(dx) > 4) gl.panBy([dx, dy], { duration: 250 });
  }, 0);
  return c;
}

// --- Botones redondos de abajo a la derecha (brújula, ubicación y, en la PC, acercar/alejar) ---
var controlesMapa = document.createElement('div');
controlesMapa.className = 'controles-mapa';
document.body.appendChild(controlesMapa);
function crearBotonMapa(clase, etiqueta, html, alTocar) {
  var b = document.createElement('button');
  b.type = 'button';
  b.className = clase;
  b.title = etiqueta;
  b.setAttribute('aria-label', etiqueta);
  b.innerHTML = html;
  b.addEventListener('click', alTocar);
  controlesMapa.appendChild(b);
  return b;
}

// v119: botón de día / noche (pedido del chofer, 24/11/2026: "un botón para poner modo noche y día cuando yo quiera").
// Muestra a qué se pasa: de día una luna, de noche un sol. Al tocarlo queda fijo (claro u oscuro); "Automático" sigue en
// Qué mostrar → Mapa de noche.
var botonDiaNoche = crearBotonMapa('boton-dia-noche', 'Cambiar a mapa de noche', '', function () {
  modoNoche = esDeNoche() ? 'claro' : 'oscuro';
  try { localStorage.setItem(CLAVE_NOCHE, JSON.stringify(modoNoche)); } catch (e) { /* sin lugar: no se recuerda */ }
  var sel = document.getElementById('mapa-noche');
  if (sel) sel.value = modoNoche;
  revisarNoche();
  ponerBotonDiaNoche();
  mostrarMensaje(modoNoche === 'oscuro' ? '🌙 Mapa de noche.' : '☀️ Mapa de día.');
  ocultarMensajeLuego(2000);
});
function ponerBotonDiaNoche() {
  var noche = esDeNoche();
  botonDiaNoche.innerHTML = '<span aria-hidden="true">' + (noche ? '☀️' : '🌙') + '</span>';
  botonDiaNoche.title = noche ? 'Cambiar a mapa de día' : 'Cambiar a mapa de noche';
  botonDiaNoche.setAttribute('aria-label', botonDiaNoche.title);
}
ponerBotonDiaNoche();
setInterval(ponerBotonDiaNoche, 60 * 1000);   // en "automático" cambia solo al salir o ponerse el sol

// Girar el mapa de a poco hasta un ángulo (0 = norte arriba; positivo = girado a la derecha, como antes)
function girarA(destino) { gl.easeTo({ bearing: -destino, duration: 350 }); }

// Brújula: la aguja roja apunta al norte. Tocarla = norte arriba.
var botonBrujula = crearBotonMapa('boton-brujula', 'Poner el norte arriba',
  '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">' +
  '<path d="M12 2.5l4.5 9.5h-9z" fill="#d50000"/><path d="M12 21.5l-4.5-9.5h9z" fill="#8a8f98"/>' +
  '<text x="12" y="10.6" text-anchor="middle" font-size="5.5" font-weight="700" fill="#fff" font-family="sans-serif">N</text></svg>',
  function () {
    // manejando: prende/apaga "el mapa gira hacia donde vas". Si no: norte arriba (o explica cómo girar)
    if (typeof nav !== 'undefined' && nav.activo) { cambiarRumbo(!nav.rumbo); return; }
    if (botonBrujula.classList.contains('al-norte')) {
      mostrarMensaje('Para girar el mapa, girá dos dedos sobre el mapa. Tocá la brújula para volver al norte.');
      ocultarMensajeLuego(3500);
    } else girarA(0);
  });
var controlBrujula = { boton: botonBrujula };

var grupos = {};           // id de capa -> capa de Leaflet
var cantidades = {};       // id de capa -> cuántas restricciones tiene
var zonasCargadas = [];
var apagadas = leerGuardado(CLAVE_CAPAS) || {};
var gruposLugares = {};    // tipo de lugar -> capa de Leaflet
var cantidadesLugares = {};
var lugaresPrendidos = leerGuardado(CLAVE_LUGARES) || {};   // arrancan apagados
var camion = camionValido(leerGuardado(CLAVE_CAMION));

// ===== 3. Medidas del camión =====
var ventana = document.getElementById('ventana-camion');
var formCamion = document.getElementById('form-camion');
var botonCancelar = document.getElementById('cancelar-camion');

function camionValido(c) {
  if (!c) return null;
  for (var k in RANGOS) {
    if (typeof c[k] !== 'number' || c[k] < RANGOS[k].min || c[k] > RANGOS[k].max) return null;
  }
  return c;
}

function mostrarResumenCamion() {
  var el = document.getElementById('camion-resumen');
  // en celulares angostos (estilos.css) el peso va abajo de la altura, más chico, para dejarle lugar al buscador
  if (camion) el.innerHTML = '<span class="c-alto">' + esc(metros(camion.altura)) + '</span><span class="c-sep"> · </span>' +
    '<span class="c-peso">' + esc(toneladas(camion.peso)) + '</span><span class="menos"> · ' + esc(metros(camion.largo)) + '</span>';
  else el.textContent = 'Medidas';
  var chip = document.getElementById('btn-camion');
  if (chip) chip.classList.toggle('falta', !camion);
}

function abrirVentanaCamion() {
  if (panel) abrirPanel(false);   // al abrir la página el panel todavía no existe
  ['altura', 'peso', 'largo'].forEach(function (k) {
    var input = document.getElementById('c-' + k);
    input.value = camion ? numero(camion[k], k === 'peso' ? 1 : 2, k === 'peso' ? 0 : 2) : '';
    marcarError(k, '');
  });
  botonCancelar.hidden = !camion;   // la primera vez hay que cargarlas sí o sí
  ventana.hidden = false;
  document.getElementById('c-altura').focus();
}

function cerrarVentanaCamion() { ventana.hidden = true; }

// Acepta "4,10", "4.10", "4,10 m", "45 t"
function leerNumero(texto) {
  var t = String(texto || '').trim().toLowerCase().replace(/\s*(m|mts|metros|t|tn|ton|toneladas)\.?$/, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return parseFloat(t);
}

function marcarError(k, texto) {
  document.getElementById('e-' + k).textContent = texto;
  document.getElementById('c-' + k).setAttribute('aria-invalid', texto ? 'true' : 'false');
}

formCamion.addEventListener('submit', function (ev) {
  ev.preventDefault();
  var nuevo = {};
  var primerError = null;
  Object.keys(RANGOS).forEach(function (k) {
    var r = RANGOS[k];
    var input = document.getElementById('c-' + k);
    var n = leerNumero(input.value);
    var error = '';
    if (input.value.trim() === '') error = 'Falta completar este dato.';
    else if (n === null) error = 'Escribí solo el número, por ejemplo ' + input.placeholder.replace('Ej: ', '') + '.';
    else if (n < r.min || n > r.max) {
      error = r.nombre + ' tiene que estar entre ' + numero(r.min, 1, 0) + ' y ' + numero(r.max, 1, 0) + ' ' + r.unidad + '.';
    }
    marcarError(k, error);
    if (error && !primerError) primerError = input;
    nuevo[k] = n;
  });
  if (primerError) { primerError.focus(); return; }
  var cambio = !camion || ['altura', 'peso', 'largo'].some(function (k) { return camion[k] !== nuevo[k]; });
  camion = nuevo;
  guardar(CLAVE_CAMION, camion);
  if (cambio && typeof anularRutaCalculada === 'function') anularRutaCalculada();
  mostrarResumenCamion();
  cerrarVentanaCamion();
  repintar();
  if (typeof ponerControles === 'function' && controles.lista.length) ponerControles();
  if (zonasIndice.length) armarPanel();   // "no pasás en N" cambia con las medidas
});
botonCancelar.addEventListener('click', cerrarVentanaCamion);
document.getElementById('btn-camion').addEventListener('click', abrirVentanaCamion);
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape' && !ventana.hidden && camion) cerrarVentanaCamion();
});

// ===== v96: elegir el dibujo del camión (pedido del chofer: "un lugar donde pueda cambiar el camión, camiones más
// realistas"). Dibujos vistos desde arriba (SVG armado acá): cabina con parabrisas, espejos, luces, escapes y ruedas que
// asoman; atrás, el tipo de carrocería. Color de la cabina a elección. Se guarda en "mapa-camiones:dibujo".
// Navegando, el camión se pone con la cabina sobre tu posición (el GPS va en la cabina) y el acoplado para atrás.
var DIBUJOS_CAMION = [
  { id: 'furgon', nombre: 'Furgón' }, { id: 'termico', nombre: 'Térmico' }, { id: 'cisterna', nombre: 'Cisterna' },
  { id: 'cerealero', nombre: 'Cerealero' }, { id: 'batea', nombre: 'Batea' }, { id: 'contenedor', nombre: 'Contenedor' },
  { id: 'jaula', nombre: 'Jaula' }, { id: 'chasis', nombre: 'Chasis' }
];
var COLORES_CABINA = [
  { id: 'naranja', nombre: 'Naranja', c: '#ff6b00' }, { id: 'rojo', nombre: 'Rojo', c: '#d62828' },
  { id: 'blanco', nombre: 'Blanco', c: '#eef1f4' }, { id: 'azul', nombre: 'Azul', c: '#1f5fbf' },
  { id: 'negro', nombre: 'Negro', c: '#2a2f37' }, { id: 'verde', nombre: 'Verde', c: '#1f8a4c' },
  { id: 'amarillo', nombre: 'Amarillo', c: '#f2b705' }, { id: 'gris', nombre: 'Gris', c: '#8a949f' }
];
var dibujoCamion = (function () {
  var d = leerGuardado('mapa-camiones:dibujo') || {};
  return { tipo: DIBUJOS_CAMION.some(function (x) { return x.id === d.tipo; }) ? d.tipo : 'furgon',
           color: COLORES_CABINA.some(function (x) { return x.id === d.color; }) ? d.color : 'naranja' };
})();
// Aclara (f > 0) u oscurece (f < 0) un color
function tonoColor(hex, f) {
  var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255, a = f < 0 ? 0 : 255, k = Math.abs(f);
  function m(v) { return Math.round(v + (a - v) * k); }
  return '#' + ((1 << 24) + (m(r) << 16) + (m(g) << 8) + m(b)).toString(16).slice(1);
}
function largoDibujo(tipo) { return tipo === 'chasis' ? 82 : 118; }
function svgCamion(tipo, colorId, horizontal) {
  var c = (COLORES_CABINA.filter(function (x) { return x.id === colorId; })[0] || COLORES_CABINA[0]).c;
  var H = largoDibujo(tipo), osc = tonoColor(c, -0.38), cla = tonoColor(c, 0.3), semi = tipo !== 'chasis';
  var g = '';
  function grad(id, stops, vertical) {
    return '<linearGradient id="' + id + '" x1="0" y1="0" x2="' + (vertical ? 0 : 1) + '" y2="' + (vertical ? 1 : 0) + '">' +
      stops.map(function (s) { return '<stop offset="' + s[0] + '" stop-color="' + s[1] + '"/>'; }).join('') + '</linearGradient>';
  }
  var defs = grad('gc', [[0, osc], [0.3, cla], [0.62, c], [1, osc]]) +
    grad('gv', [[0, '#6f8daa'], [1, '#18232f']], true) +
    grad('gm', [[0, '#6f7983'], [0.45, '#f5f7f9'], [0.62, '#c3c9d0'], [1, '#626c76']]) +
    grad('gb', [[0, '#aab3be'], [0.1, '#f6f8fa'], [0.9, '#edf0f4'], [1, '#a3adb8']]);
  var y0 = 31, y1 = H - 2, alto = y1 - y0;
  // ruedas que asoman (abajo de todo)
  g += '<rect x="5" y="6" width="30" height="6" rx="1.5" fill="#14161a"/>';
  if (semi) {
    // duales del tractor y ejes del semi: las cubiertas a los costados y el eje finito en el medio
    g += '<rect x="4.6" y="29" width="7" height="12" rx="2" fill="#14161a"/><rect x="28.4" y="29" width="7" height="12" rx="2" fill="#14161a"/>';
    [H - 27, H - 20, H - 13].forEach(function (y) {
      g += '<rect x="4" y="' + y + '" width="7.5" height="5" rx="1.3" fill="#14161a"/><rect x="28.5" y="' + y + '" width="7.5" height="5" rx="1.3" fill="#14161a"/>' +
           '<rect x="11" y="' + (y + 1.8) + '" width="18" height="1.4" fill="#2b2e34"/>';
    });
  } else {
    [H - 22, H - 15].forEach(function (y) { g += '<rect x="4.3" y="' + y + '" width="31.4" height="5" rx="1.3" fill="#14161a"/>'; });
  }
  // chasis y quinta rueda (se ve entre la cabina y el semirremolque)
  if (semi) g += '<rect x="11" y="26" width="18" height="10" fill="#2b2e34"/><circle cx="20" cy="31" r="4" fill="#3d424a" stroke="#5b616b" stroke-width=".8"/>';
  // --- carrocería ---
  function caja(relleno, borde) { return '<rect x="5" y="' + y0 + '" width="30" height="' + alto + '" rx="2" fill="' + relleno + '" stroke="' + borde + '" stroke-width=".7"/>'; }
  var i, y;
  if (tipo === 'furgon' || tipo === 'chasis' || tipo === 'termico') {
    g += caja('url(#gb)', '#7d8794');
    for (y = y0 + 6; y < y1 - 4; y += 6.5) g += '<path d="M6 ' + y + 'H34" stroke="#d3d9e0" stroke-width=".7"/>';
    g += '<rect x="5.6" y="' + (y1 - 3.4) + '" width="28.8" height="3" fill="#c0c8d1"/><path d="M20 ' + (y1 - 3.4) + 'V' + (y1 - 0.4) + '" stroke="#86909c" stroke-width=".6"/>';
    if (tipo === 'termico') {   // equipo de frío adelante y franjas del color de la cabina
      g += '<rect x="6.2" y="' + (y0 + 4) + '" width="1.6" height="' + (alto - 8) + '" fill="' + c + '"/><rect x="32.2" y="' + (y0 + 4) + '" width="1.6" height="' + (alto - 8) + '" fill="' + c + '"/>';
      g += '<rect x="9" y="' + (y0 - 1) + '" width="22" height="7" rx="1.6" fill="#e3e7ec" stroke="#87919d" stroke-width=".6"/>';
      for (i = 0; i < 6; i++) g += '<path d="M' + (11 + i * 1.6) + ' ' + y0 + 'v5" stroke="#9aa4af" stroke-width=".5"/>';
      g += '<circle cx="25.5" cy="' + (y0 + 2.5) + '" r="2.4" fill="#3b4048"/><circle cx="25.5" cy="' + (y0 + 2.5) + '" r=".8" fill="#9aa4af"/>';
    }
    if (tipo === 'chasis') g += '<rect x="5.6" y="' + (y0 + 0.4) + '" width="28.8" height="2" fill="' + c + '" opacity=".85"/>';
  } else if (tipo === 'cisterna') {
    defs += grad('gt', [[0, '#68727c'], [0.28, '#dfe4e9'], [0.45, '#ffffff'], [0.6, '#c5cbd2'], [1, '#5d6771']]);
    g += '<rect x="6" y="' + (y0 + 1) + '" width="28" height="' + (alto - 1) + '" rx="13" fill="url(#gt)" stroke="#56606a" stroke-width=".6"/>';
    [y0 + 22, y0 + 42, y0 + 62].forEach(function (yy) { g += '<path d="M6.6 ' + yy + 'H33.4" stroke="#8b949d" stroke-width=".7"/>'; });
    g += '<rect x="18" y="' + (y0 + 7) + '" width="4" height="' + (alto - 14) + '" fill="#949da7"/>';
    for (y = y0 + 8; y < y1 - 7; y += 2.2) g += '<path d="M18 ' + y + 'H22" stroke="#6f7882" stroke-width=".4"/>';
    [y0 + 13, y0 + 32, y0 + 52, y0 + 72].forEach(function (yy) {
      g += '<circle cx="20" cy="' + yy + '" r="3.3" fill="#d9dee3" stroke="#5c656f" stroke-width=".8"/><circle cx="20" cy="' + yy + '" r="1.3" fill="#8b949d"/>';
    });
  } else if (tipo === 'cerealero') {
    defs += grad('gl', [[0, '#2c4a24'], [0.5, '#5f904a'], [1, '#2c4a24']]);
    g += caja('#4c525a', '#33383f') + '<rect x="6.2" y="' + (y0 + 1.2) + '" width="27.6" height="' + (alto - 2.4) + '" rx="3" fill="url(#gl)"/>';
    for (y = y0 + 7; y < y1 - 3; y += 7) g += '<path d="M6.5 ' + y + 'Q20 ' + (y - 2.2) + ' 33.5 ' + y + '" stroke="#243d1e" stroke-width=".9" fill="none"/>';
    for (y = y0 + 4; y < y1 - 2; y += 7) g += '<path d="M6.2 ' + y + 'h1.6M32.2 ' + y + 'h1.6" stroke="#d9c98f" stroke-width=".8"/>';
  } else if (tipo === 'batea') {
    defs += '<radialGradient id="gr" cx=".5" cy=".5" r=".55"><stop offset="0" stop-color="#d8b985"/><stop offset="1" stop-color="#8a6841"/></radialGradient>';
    g += caja('#7b838d', '#474e56') + '<rect x="7" y="' + (y0 + 2) + '" width="26" height="' + (alto - 4) + '" rx="1" fill="#5e4a33"/>';
    g += '<ellipse cx="20" cy="' + (y0 + alto / 2) + '" rx="12.4" ry="' + (alto / 2 - 3) + '" fill="url(#gr)"/>';
    var piedras = [[13, 12], [24, 18], [17, 27], [28, 33], [11, 40], [21, 46], [26, 55], [14, 60], [19, 68], [25, 74], [12, 78]];
    piedras.forEach(function (p, k) { g += '<circle cx="' + p[0] + '" cy="' + (y0 + p[1]) + '" r="' + (k % 2 ? 0.9 : 1.2) + '" fill="' + (k % 3 ? '#6f5232' : '#efdcb3') + '"/>'; });
    for (y = y0 + 10; y < y1 - 4; y += 10) g += '<path d="M5 ' + y + 'h2M33 ' + y + 'h2" stroke="#4a5058" stroke-width="1"/>';
  } else if (tipo === 'contenedor') {
    var cc = colorId === 'azul' ? '#b7412e' : '#2c6db3';
    defs += grad('gk', [[0, tonoColor(cc, -0.3)], [0.5, tonoColor(cc, 0.15)], [1, tonoColor(cc, -0.3)]]);
    g += caja('url(#gk)', tonoColor(cc, -0.45));
    for (y = y0 + 2.4; y < y1 - 1; y += 2.4) g += '<path d="M5.6 ' + y + 'H34.4" stroke="#ffffff" stroke-opacity=".16" stroke-width=".8"/>';
    [[5, y0], [32.6, y0], [5, y1 - 2.4], [32.6, y1 - 2.4]].forEach(function (p) { g += '<rect x="' + p[0] + '" y="' + p[1] + '" width="2.4" height="2.4" fill="#d5dade"/>'; });
  } else if (tipo === 'jaula') {
    g += caja('#3a2c21', '#2a1f17');
    for (y = y0 + 3; y < y1 - 1; y += 3.6) g += '<path d="M6 ' + y + 'H34" stroke="#bac1c9" stroke-width="1.2"/>';
    g += '<rect x="5" y="' + y0 + '" width="2" height="' + alto + '" fill="#9aa2ab"/><rect x="33" y="' + y0 + '" width="2" height="' + alto + '" fill="#9aa2ab"/>' +
         '<rect x="19.2" y="' + y0 + '" width="1.6" height="' + alto + '" fill="#8e969f"/>';
  }
  // --- cabina (arriba de todo; el frente mira para arriba) ---
  g += '<path d="M7.5 9.5L3.6 8.6M32.5 9.5L36.4 8.6" stroke="#2a2e35" stroke-width="1"/>' +
       '<rect x="1.2" y="6.4" width="3" height="5.6" rx="1" fill="#2a2e35"/><rect x="35.8" y="6.4" width="3" height="5.6" rx="1" fill="#2a2e35"/>' +
       '<rect x="6" y="2" width="28" height="' + (semi ? 26 : 27) + '" rx="5" fill="url(#gc)"/>' +
       '<rect x="6.5" y="1" width="27" height="3" rx="1.4" fill="#30343b"/>' +
       '<rect x="8" y="1.4" width="4.2" height="1.6" rx=".6" fill="#fff4c9"/><rect x="27.8" y="1.4" width="4.2" height="1.6" rx=".6" fill="#fff4c9"/>' +
       '<path d="M8.6 5.4H31.4L30.4 11.2H9.6Z" fill="url(#gv)"/>' +
       '<path d="M10.4 6.2H16.5L15 10.3" stroke="#a9bfd4" stroke-width=".6" fill="none" opacity=".75"/>' +
       '<rect x="9" y="12.2" width="22" height="' + (semi ? 13.6 : 14.6) + '" rx="3.5" fill="' + cla + '" opacity=".5"/>' +
       '<path d="M9.4 13.2Q20 10.6 30.6 13.2V18.4Q20 16.2 9.4 18.4Z" fill="' + tonoColor(c, 0.45) + '" opacity=".65"/>';
  [13, 16.5, 20, 23.5, 27].forEach(function (x) { g += '<circle cx="' + x + '" cy="12.4" r=".75" fill="#ffb347"/>'; });
  g += '<rect x="6.4" y="22" width="2.4" height="6" rx="1" fill="url(#gm)"/><rect x="31.2" y="22" width="2.4" height="6" rx="1" fill="url(#gm)"/>';
  var cuerpo = '<defs>' + defs + '</defs>' + g;
  if (horizontal) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + H + ' 40"><g transform="translate(' + H + ' 0) rotate(90)">' + cuerpo + '</g></svg>';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 ' + H + '">' + cuerpo + '</svg>';
}
function urlSvg(svg) { return 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")'; }
// Pone el dibujo elegido en el camión del mapa (variables de CSS) y en los dibujitos de los botones
function aplicarDibujoCamion() {
  var r = document.documentElement.style, H = largoDibujo(dibujoCamion.tipo);
  r.setProperty('--camion-img', urlSvg(svgCamion(dibujoCamion.tipo, dibujoCamion.color)));
  r.setProperty('--camion-alto', (H * 0.6).toFixed(1) + 'px');
  r.setProperty('--camion-h-img', urlSvg(svgCamion(dibujoCamion.tipo, dibujoCamion.color, true)));
  // v103: colores de los costados del camión en 3D
  var c = (COLORES_CABINA.filter(function (x) { return x.id === dibujoCamion.color; })[0] || COLORES_CABINA[0]).c;
  var cc = dibujoCamion.color === 'azul' ? '#b7412e' : '#2c6db3';
  var LADOS = {
    furgon: 'linear-gradient(to right, #b9c2cc, #f4f6f9)', chasis: 'linear-gradient(to right, #b9c2cc, #f4f6f9)',
    termico: 'linear-gradient(to right, #cfd6de, #ffffff 62%, ' + c + ' 62% 74%, #ffffff 74%)',
    cisterna: 'linear-gradient(to right, #6f7983, #dfe4e9 45%, #ffffff 65%, #a7b0b9)',
    cerealero: 'linear-gradient(to right, #34552a, #6c9a55)', batea: 'linear-gradient(to right, #5d646d, #8f97a1)',
    contenedor: 'repeating-linear-gradient(to bottom, ' + cc + ' 0 3px, ' + tonoColor(cc, -0.3) + ' 3px 4px)',
    jaula: 'repeating-linear-gradient(to right, #c3cad2 0 1.6px, #3a2b20 1.6px 4px)'
  };
  r.setProperty('--camion-color', c);
  r.setProperty('--camion-lado', LADOS[dibujoCamion.tipo] || LADOS.furgon);
  var semi = dibujoCamion.tipo !== 'chasis', ini = semi ? 31 : 30;
  r.setProperty('--acoplado-top', (3 + ini * 0.6).toFixed(1) + 'px');
  r.setProperty('--acoplado-img-y', (-ini * 0.6).toFixed(1) + 'px');
  r.setProperty('--acoplado-largo', ((H - 2 - ini) * 0.6).toFixed(1) + 'px');
}
aplicarDibujoCamion();
function abrirElegirCamion() {
  var fondoV = document.getElementById('ventana-dibujo');
  if (!fondoV) {
    fondoV = document.createElement('div');
    fondoV.id = 'ventana-dibujo';
    fondoV.className = 'ventana-fondo ventana-dibujo-fondo';
    fondoV.innerHTML = '<div class="ventana ventana-dibujo" role="dialog" aria-modal="true" aria-labelledby="titulo-dibujo">' +
      '<h2 id="titulo-dibujo">Elegí tu camión</h2>' +
      '<p class="ventana-ayuda">Así se va a ver tu camión en el mapa cuando manejás.</p>' +
      '<div id="dibujo-vista" class="dibujo-vista" aria-hidden="true"></div>' +
      '<div class="dibujo-sub">Tipo</div><div id="dibujo-tipos" class="dibujo-tipos"></div>' +
      '<div class="dibujo-sub">Color de la cabina</div><div id="dibujo-colores" class="dibujo-colores"></div>' +
      '<div class="ventana-botones"><button id="dibujo-listo" class="boton boton-principal" type="button">Listo</button></div></div>';
    document.body.appendChild(fondoV);
    fondoV.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-tipo-camion], [data-color-camion]');
      if (t) {
        if (t.hasAttribute('data-tipo-camion')) dibujoCamion.tipo = t.getAttribute('data-tipo-camion');
        else dibujoCamion.color = t.getAttribute('data-color-camion');
        guardar('mapa-camiones:dibujo', dibujoCamion);
        aplicarDibujoCamion();
        armarElegirCamion();
        return;
      }
      if (ev.target === fondoV || ev.target.id === 'dibujo-listo') fondoV.hidden = true;
    });
  }
  armarElegirCamion();
  fondoV.hidden = false;
}
function armarElegirCamion() {
  document.getElementById('dibujo-vista').style.backgroundImage = urlSvg(svgCamion(dibujoCamion.tipo, dibujoCamion.color, true));
  document.getElementById('dibujo-tipos').innerHTML = DIBUJOS_CAMION.map(function (d) {
    var sel = d.id === dibujoCamion.tipo;
    return '<button type="button" class="dibujo-tipo' + (sel ? ' elegido' : '') + '" data-tipo-camion="' + d.id + '" aria-pressed="' + sel + '">' +
      '<i style=\'background-image:' + urlSvg(svgCamion(d.id, dibujoCamion.color, true)).replace(/'/g, '%27') + '\'></i>' + esc(d.nombre) + '</button>';
  }).join('');
  document.getElementById('dibujo-colores').innerHTML = COLORES_CABINA.map(function (k) {
    var sel = k.id === dibujoCamion.color;
    return '<button type="button" class="dibujo-color' + (sel ? ' elegido' : '') + '" data-color-camion="' + k.id + '" aria-pressed="' + sel +
      '" aria-label="' + k.nombre + '" title="' + k.nombre + '" style="background:' + k.c + '"></button>';
  }).join('');
}
['btn-dibujo-camion', 'abrir-dibujo'].forEach(function (id) {
  var b = document.getElementById(id);
  if (b) b.addEventListener('click', function () { if (id === 'btn-dibujo-camion') abrirPanel(false); abrirElegirCamion(); });
});

// ===== 4. ¿Pasa o no pasa? =====
// Devuelve: estado ('no' | 'si' | 'sin_dato' | 'aviso'), y la medida y el límite comparados
// v86: normas que rigen solo algunos días y horas (ej. Ruta 307 a Tafí del Valle: viernes a domingo de 5 a 23 h).
// Se mira la hora del teléfono: fuera de ese horario queda amarillo (ojo), adentro rojo.
function enHorario(h, cuando) {
  if (typeof h === 'string') { try { h = JSON.parse(h); } catch (e) { return true; } }
  if (!h || !h.dias) return true;
  var d = cuando || new Date(), hora = d.getHours() + d.getMinutes() / 60;
  if (h.hasta > h.desde) return h.dias.indexOf(d.getDay()) >= 0 && hora >= h.desde && hora < h.hasta;
  // pasa la medianoche (ej. de 22 a 6): después de las 22 cuenta el día de hoy; antes de las 6, el de ayer
  if (hora >= h.desde) return h.dias.indexOf(d.getDay()) >= 0;
  return hora < h.hasta && h.dias.indexOf((d.getDay() + 6) % 7) >= 0;
}
function horarioDe(p) {
  if (typeof p.horario === 'string') { try { return JSON.parse(p.horario); } catch (e) { return null; } }
  return p.horario || null;
}
// cada 5 minutos: si una norma con horario empezó o terminó, se vuelve a pintar (rojo <-> amarillo)
var horarioFirma = '';   // v89: antes null (el primer control no repintaba aunque el horario hubiera empezado)
setInterval(function () {
  var firma = '';
  if (grupos.prohibido) grupos.prohibido.eachLayer(function (l) {
    var p = l.feature && l.feature.properties;
    if (p && p.horario) firma += enHorario(p.horario) ? '1' : '0';
  });
  if (firma !== horarioFirma) pedirRepintar();
  horarioFirma = firma;
}, 5 * 60 * 1000);

function evaluar(p) {
  if (p.capa === 'prohibido') {
    // ordenanzas como "prohibido camiones de más de 6 t": un camión liviano sí puede pasar
    if (p.peso_desde && camion && camion.peso <= p.peso_desde) return { estado: 'si', norma: true };
    // v127: no prohíbe pasar: avisa que ahí hay horarios o permiso para cargar y descargar (amarillo, no se esquiva)
    if (p.solo_aviso) return { estado: 'sin_dato', norma: true, soloAviso: true };
    if (p.horario && !enHorario(p.horario)) return { estado: 'sin_dato', norma: true, fueraDeHorario: true };
    // zonas imposibles para camiones largos (semis): con uno corto no es rojo, pero hay que verificar
    if (p.largo_desde && camion && camion.largo <= p.largo_desde) return { estado: 'sin_dato', norma: true };
    return { estado: 'no', norma: !!(p.peso_desde || p.largo_desde) };
  }
  if (p.capa === 'sin_salida') return { estado: 'aviso' };
  // pilotes y bloques cortan el paso; un portón puede estar abierto o cerrado
  if (p.capa === 'barrera') return { estado: p.bloquea ? 'no' : 'sin_dato' };
  if (p.capa === 'obra') return { estado: 'sin_dato' };
  if (p.capa === 'corte') return { estado: p.cortada ? 'no' : 'sin_dato' };   // en vivo (TomTom)
  var medida = MEDIDA_DE_CAPA[p.capa];
  if (!medida || typeof p.limite !== 'number' || !isFinite(p.limite) || !camion) return { estado: 'sin_dato', medida: medida };   // v124
  var valor = medidaCamion(medida);
  // Ancho de la calle (no un cartel de ancho máximo): hace falta medio metro más que el camión (espejos)
  if (p.calzada) {
    return { estado: p.limite < valor + 0.5 ? 'no' : 'sin_dato', calzada: true, medida: medida, valor: valor, limite: p.limite };
  }
  // Igual al límite: el cartel permite pasar, pero se avisa que es justo
  var justo = Math.abs(valor - p.limite) < 0.005;
  return { estado: valor > p.limite && !justo ? 'no' : 'si', justo: justo, medida: medida,
           valor: valor, limite: p.limite };
}

// ===== 5. Carga de datos =====
mostrarResumenCamion();
if (!camion) abrirVentanaCamion();

// Cada zona se baja recién cuando se la mira (o cuando una ruta pasa por ella):
// así el celular no tiene que bajar todas las zonas al abrir la página.
var zonasIndice = [];         // lo que dice datos/zonas.json (todas las zonas disponibles)
var zonasPedidas = {};        // id de zona -> promesa de su carga
var ZOOM_MINIMO_DATOS = 9;    // más lejos que esto no se baja nada (sería el país entero)
var zonasCargando = 0;
var zonasOk = {};             // zonas que se cargaron bien

CAPAS.forEach(function (c) {
  cantidades[c.id] = 0;
  grupos[c.id] = crearCapa([]);
});
LUGARES.forEach(function (l) {
  cantidadesLugares[l.id] = 0;
  gruposLugares[l.id] = crearCapaLugares([]);
});

// v124: con tiempo límite (25 s): con una rayita de señal la ruta quedaba "Revisando..." sin fin. Y si NO es obligatorio y
// falla, se marca `fallo` (no es lo mismo "no hay archivo" que "no lo pude bajar").
function bajarJSON(archivo, obligatorio) {
  if (!archivo) return Promise.resolve({ features: [] });
  var pedido = conTiempoLimite('datos/' + archivo, { cache: 'no-cache' }, 25)
    .then(function (r) { if (!r.ok) throw new Error(archivo + ' ' + r.status); return r.json(); });
  return obligatorio ? pedido : pedido.catch(function (e) { console.error(e); return { features: [], fallo: true }; });
}

// Las restricciones de una zona (lo que hace falta para revisar una ruta). v73: los lugares y la red de tránsito
// pesado van aparte (cargarZona): en un viaje largo se bajaban los de todas las ciudades del camino (varios MB).
var zonasExtras = {};          // id de zona -> promesa de sus lugares y su red
var zonasExtrasListas = {};    // id de zona -> true cuando ya llegaron (v89: para no avisar "sin estaciones" de más)
function cargarZona(z) {
  if (!zonasExtras[z.id]) {
    // v115: + gomerías y talleres que faltaban en OpenStreetMap, sacados de Overture Maps (z.overture)
    zonasExtras[z.id] = Promise.all([bajarJSON(z.lugares), bajarJSON(z.red), bajarJSON(z.overture)]).then(function (r) {
      try {
        r[0].features = r[0].features.concat(r[2].features || []);
        agregarExtrasZona({ zona: z, lugares: r[0], red: r[1] });
        zonasExtrasListas[z.id] = !r[0].fallo;   // v124: si los lugares no bajaron, no se avisa "sin estaciones" de más
      } catch (e) { console.error(e); }
    });
  }
  return Promise.all([cargarRestriccionesZona(z), zonasExtras[z.id]]);
}
function agregarExtrasZona(r) {
  r.lugares.features.forEach(agregarLugar);
  agregarRedPesada(r);
  mostrarLugares();
  armarPanelLugares();
}
function cargarRestriccionesZona(z) {
  if (zonasPedidas[z.id]) return zonasPedidas[z.id];
  zonasCargando++;
  if (!(typeof nav !== 'undefined' && nav && nav.activo)) mostrarMensaje('Cargando ' + z.titulo + '...');   // v124: manejando, sin cartel
  // v124: las normas (ordenanzas: microcentro de Tucumán, centro de Mar del Plata...) y los obstáculos TAMBIÉN son
  // obligatorios si la zona los tiene. Antes, si fallaban por mala señal, la zona quedaba como "revisada" sin esas reglas:
  // la ruta podía cruzar una zona prohibida y decir "sin problemas". Ahora la zona entera se vuelve a pedir.
  zonasPedidas[z.id] = Promise.all([bajarJSON(z.archivo, true), bajarJSON(z.normas, !!z.normas), bajarJSON(z.obstaculos, !!z.obstaculos)])
    .then(function (r) {
      zonasCargando--;
      // las normas locales (ordenanzas) se suman a las restricciones de OpenStreetMap
      try {
        agregarZona({ zona: z, datos: { features: r[0].features.concat(r[1].features, r[2].features) }, lugares: { features: [] }, red: null });
        zonasOk[z.id] = true;
      } catch (e) { console.error(e); }
      if (!zonasCargando && /^Cargando /.test(document.getElementById('mensaje').textContent)) ocultarMensaje();
    }, function (e) {
      zonasCargando--;
      console.error(e);
      delete zonasPedidas[z.id];   // se puede volver a intentar
      z.reintentar = Date.now() + 20000;   // v124: mirando el mapa, recién a los 20 s (antes, en cada movimiento)
      mostrarMensaje('No pude cargar ' + z.titulo + '. Revisá la conexión y mové el mapa para reintentar.', true);
    });
  return zonasPedidas[z.id];
}

function agregarZona(r) {
  zonasCargadas.push(r);
  r.datos.features.forEach(function (f) {
    var g = grupos[f.properties.capa];
    if (!g) return;
    // si la misma restricción ya vino con el resto del país, queda la de la zona
    var k = clavePais(f.properties);
    if (k) {
      enZonas[k] = true;
      if (pais.capas[k]) { g.removeLayer(pais.capas[k]); cantidades[f.properties.capa]--; delete pais.capas[k]; }
    }
    g.addData(f);
    cantidades[f.properties.capa]++;
  });
  // (los lugares y la red llegan aparte: agregarExtrasZona; los bordes de lo rojo nuevo se agregan solos: anotarNuevo)
  if (!panel.hidden) armarPanel();
  armarPanelLugares();
  revisarAvisoZona();
}

// Zonas que tocan un rectángulo (con un margen)
function zonasEn(limites) {
  return zonasIndice.filter(function (z) { return z.limites && L.latLngBounds(z.limites).pad(0.05).intersects(limites); });
}
// Zonas por donde pasan uno o varios recorridos. No el rectángulo entero: en un viaje en diagonal
// (Mar del Plata → Córdoba) el rectángulo toca casi todas las zonas y el celular bajaría varios MB de más.
function zonasEnRutas(listas) {
  // v125: más rápido en viajes largos: solo las zonas que tocan el rectángulo de la ruta, sin objetos por cada punto y
  // salteando los puntos pegados al último que se miró (a menos de ~400 m). Se llama unas 10 veces por viaje largo.
  var cajas = zonasIndice.map(function (z) {
    var b = L.latLngBounds(z.limites).pad(0.02);
    return { z: z, s: b.getSouth(), n: b.getNorth(), o: b.getWest(), e: b.getEast() };
  });
  var res = {};
  listas.forEach(function (puntos) {
    if (!puntos.length) return;
    var s0 = Infinity, n0 = -Infinity, o0 = Infinity, e0 = -Infinity, i;
    for (i = 0; i < puntos.length; i++) {
      if (puntos[i][0] < s0) s0 = puntos[i][0];
      if (puntos[i][0] > n0) n0 = puntos[i][0];
      if (puntos[i][1] < o0) o0 = puntos[i][1];
      if (puntos[i][1] > e0) e0 = puntos[i][1];
    }
    var cerca = cajas.filter(function (c) { return !res[c.z.id] && c.s <= n0 && c.n >= s0 && c.o <= e0 && c.e >= o0; });
    if (!cerca.length) return;
    var ult = null;
    for (i = 0; i < puntos.length; i++) {
      var a = puntos[i], b = puntos[i + 1] || a;
      var largo = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      if (ult && i < puntos.length - 1 && largo < 0.004 && Math.abs(a[0] - ult[0]) < 0.004 && Math.abs(a[1] - ult[1]) < 0.004) continue;
      ult = a;
      var n = Math.max(1, Math.ceil(largo / 0.018));   // un punto cada ~2 km como mínimo
      for (var k = 0; k < n; k++) {
        var lat = a[0] + (b[0] - a[0]) * k / n, lng = a[1] + (b[1] - a[1]) * k / n;
        for (var j = 0; j < cerca.length; j++) {
          var c = cerca[j];
          if (!res[c.z.id] && lat >= c.s && lat <= c.n && lng >= c.o && lng <= c.e) res[c.z.id] = c.z;
        }
      }
    }
  });
  return Object.keys(res).map(function (k) { return res[k]; });
}
function cargarZonasEnRutas(listas) { return Promise.all(zonasEnRutas(listas).map(cargarRestriccionesZona)); }
function zonasSinCargarEnRutas(listas) {
  var res = zonasEnRutas(listas).filter(function (z) { return !zonasOk[z.id]; }).map(function (z) { return z.titulo; });
  // v124: también las restricciones de las rutas (fuera de las ciudades) que no se pudieron bajar
  if (Object.keys(pais.fallo).length &&
      celdasEnRutas(pais.celdas, listas).some(function (c) { return pais.fallo[c.archivo]; })) res.push('las rutas fuera de las ciudades');
  return res;
}
function cargarZonasEn(limites) {
  return Promise.all(zonasEn(limites).map(cargarZona));
}
function cargarZonasVisibles() {
  if (!zonasIndice.length) return;
  var m = document.getElementById('mensaje');
  if (mapa.getZoom() < ZOOM_MINIMO_DATOS) {
    if (!zonasCargadas.length) mostrarMensaje('Acercá el mapa a una ciudad para ver las restricciones.');
    return;
  }
  if (/^Acercá el mapa|^Todavía no hay datos|^Acá solo hay/.test(m.textContent)) ocultarMensaje();
  cargarPaisEn(mapa.getBounds().pad(0.2));
  cargarLugaresVista();
  var visibles = zonasEn(mapa.getBounds().pad(0.2));
  if (!visibles.length && !zonasCargando) {
    // fuera de las ciudades descargadas: se avisa una vez qué hay y qué no
    if (pais.celdas.length) {
      if (pais.avisado) return;
      pais.avisado = true;
      mostrarMensaje('Acá solo hay restricciones cargadas en rutas y calles (alturas, pesos, prohibidos). ' +
                     'Las calles sin salida y los pasos bajos calculados están solo en las ciudades de Capas → "Ir a una ciudad".');
      setTimeout(function () { if (/^Acá solo hay/.test(m.textContent)) ocultarMensaje(); }, 9000);
      return;
    }
    mostrarMensaje('Todavía no hay datos de esta zona. Las ciudades con datos están en Capas → "Ir a una ciudad".');
    setTimeout(function () { if (/^Todavía no hay datos/.test(m.textContent)) ocultarMensaje(); }, 6000);
    return;
  }
  visibles.forEach(function (z) { if (!(z.reintentar > Date.now())) cargarZona(z); });
}
// v124: navegando, la cámara se mueve cuadro a cuadro y MapLibre avisa "terminó de moverse" en CADA cuadro (60 por segundo):
// bajar zonas, cortes y guardar la vista se hacían 60 veces por segundo (el chofer: "se traba"). Navegando, como mucho
// una vez cada 2 segundos (y siempre una última vez al parar); sin navegar, como antes.
function conFreno(fn, ms) {
  var ult = 0, timer = 0;
  function correr() { ult = Date.now(); fn(); }
  return function () {
    clearTimeout(timer);
    var falta = (typeof nav !== 'undefined' && nav && nav.activo ? (ms || 2000) : 0) - (Date.now() - ult);
    if (falta > 0) timer = setTimeout(correr, falta); else correr();
  };
}
mapa.on('moveend', conFreno(cargarZonasVisibles));

// --- Resto del país: restricciones cargadas en OSM fuera de las zonas (rutas, pueblos) ---
// Las baja scripts/descargar_pais.py en cuadrados de 2° (datos/pais/*.geojson, índice datos/pais.json).
// Se bajan los cuadrados que se miran (zoom >= 9) y los de por donde pasa una ruta.
var pais = { celdas: [], pedidas: {}, cargadas: 0, actualizado: null, timer: null, avisado: false, capas: {}, fallo: {} };
var enZonas = {};   // restricciones ya cargadas por alguna zona (para no ponerlas dos veces)
function clavePais(p) { return p.osm && /^(altura|peso|largo|prohibido)$/.test(p.capa) ? p.osm + '|' + p.capa : null; }
fetch('datos/pais.json', { cache: 'no-cache' })
  .then(function (r) { return r.ok ? r.json() : null; })
  .then(function (d) {
    if (!d || !d.celdas) return;
    pais.celdas = d.celdas;
    pais.actualizado = d.actualizado;
    if (mapa.getZoom() >= ZOOM_MINIMO_DATOS) cargarPaisEn(mapa.getBounds().pad(0.2));
    // si ya se dijo "no hay datos" (el índice del país llegó después), se corrige el cartel
    if (/^Todavía no hay datos/.test(document.getElementById('mensaje').textContent)) cargarZonasVisibles();
  })
  .catch(function (e) { console.warn('Sin datos del resto del país:', e); });

function cargarCeldaPais(c) {
  if (pais.pedidas[c.archivo]) return pais.pedidas[c.archivo];
  pais.pedidas[c.archivo] = bajarJSON(c.archivo, true).then(function (d) {
    d.features.forEach(function (f) {
      var g = grupos[f.properties.capa], k = clavePais(f.properties);
      if (!g || (k && (enZonas[k] || pais.capas[k]))) return;
      g.addData(f);
      cantidades[f.properties.capa]++;
      if (k) { var capas = g.getLayers(); pais.capas[k] = capas[capas.length - 1]; }
    });
    pais.cargadas++;
    delete pais.fallo[c.archivo];
    clearTimeout(pais.timer);   // si llegan varios cuadrados juntos, se redibuja una vez
    pais.timer = setTimeout(function () { if (zonasIndice.length && !panel.hidden) armarPanel(); }, 250);
  }, function (e) {
    console.error(e);
    delete pais.pedidas[c.archivo];   // se puede volver a intentar
    pais.fallo[c.archivo] = true;     // v124: la ruta avisa que no pudo revisar ese pedazo
    c.reintentar = Date.now() + 20000;
  });
  return pais.pedidas[c.archivo];
}
function cargarPaisEn(limites) {
  return Promise.all(pais.celdas.filter(function (c) {
    return !(c.reintentar > Date.now()) && L.latLngBounds(c.limites).intersects(limites);
  }).map(cargarCeldaPais));
}
// Los cuadrados por donde pasan uno o varios recorridos (no el rectángulo entero: en un viaje en diagonal serían muchos)
function celdasEnRutas(celdas, listas) {
  var pedir = {};
  if (!celdas.length) return [];
  listas.forEach(function (puntos) {
    for (var i = 0; i < puntos.length; i++) {
      var a = puntos[i], b = puntos[i + 1] || a;
      var n = Math.max(1, Math.ceil(L.latLng(a).distanceTo(b) / 20000));   // un punto cada 20 km como mínimo
      for (var k = 0; k < n; k++) {
        var lat = a[0] + (b[0] - a[0]) * k / n, lng = a[1] + (b[1] - a[1]) * k / n;
        celdas.forEach(function (c) {
          if (lat >= c.limites[0][0] && lat <= c.limites[1][0] && lng >= c.limites[0][1] && lng <= c.limites[1][1]) pedir[c.archivo] = c;
        });
      }
    }
  });
  return Object.keys(pedir).map(function (k) { return pedir[k]; });
}
// (también baja las estaciones de servicio, paradores y gomerías de esos cuadrados, para la lista de la ruta)
function cargarPaisEnRutas(listas) {
  return Promise.all(celdasEnRutas(pais.celdas, listas).map(cargarCeldaPais)
    .concat(celdasEnRutas(paisLugares.celdas, listas).map(cargarCeldaLugares)));
}

// --- Lugares útiles del resto del país (estaciones de servicio, paradores, gomerías... en las rutas) ---
// Los baja scripts/descargar_lugares_pais.py en cuadrados de 2° (datos/pais-lugares/*.geojson, índice
// datos/pais-lugares.json). Se bajan los de lo que se ve (solo si los lugares están prendidos y el mapa cerca) y
// los de por donde pasa una ruta (para "Dónde cargar y parar en el camino").
var paisLugares = { celdas: [], pedidas: {}, listas: {}, timer: null };   // listas: cuadrados ya bajados bien
var lugarVisto = {};   // osm -> true: un lugar que viene en una zona y en el país va una sola vez
fetch('datos/pais-lugares.json', { cache: 'no-cache' })
  .then(function (r) { return r.ok ? r.json() : null; })
  .then(function (d) {
    if (!d || !d.celdas) return;
    paisLugares.celdas = d.celdas;
    cargarLugaresVista();
  })
  .catch(function (e) { console.warn('Sin lugares del resto del país:', e); });
function agregarLugar(f) {
  var k = f.properties.osm, g = gruposLugares[f.properties.tipo];
  if (!g || (k && lugarVisto[k])) return false;
  if (lugarCerrado(f)) return false;   // v114: un chofer avisó que ya no está
  if (k) lugarVisto[k] = true;
  g.addData(f);
  cantidadesLugares[f.properties.tipo]++;
  return true;
}
function cargarCeldaLugares(c) {
  if (paisLugares.pedidas[c.archivo]) return paisLugares.pedidas[c.archivo];
  paisLugares.pedidas[c.archivo] = bajarJSON(c.archivo, true).then(function (d) {
    var n = 0;
    paisLugares.listas[c.archivo] = true;
    d.features.forEach(function (f) { if (agregarLugar(f)) n++; });
    if (!n) return;
    clearTimeout(paisLugares.timer);   // varios cuadrados juntos: se redibuja una vez
    paisLugares.timer = setTimeout(function () { mostrarLugares(); armarPanelLugares(); }, 250);
  }, function (e) {
    console.error(e);
    delete paisLugares.pedidas[c.archivo];   // se puede volver a intentar
    c.reintentar = Date.now() + 20000;   // v124
  });
  return paisLugares.pedidas[c.archivo];
}
function cargarLugaresVista() {
  if (!paisLugares.celdas.length || mapa.getZoom() < ZOOM_LUGARES_LEJOS) return;
  if (!LUGARES.some(function (l) { return lugaresPrendidos[l.id]; })) return;
  var lim = mapa.getBounds().pad(0.2);
  paisLugares.celdas.forEach(function (c) {
    if (!(c.reintentar > Date.now()) && L.latLngBounds(c.limites).intersects(lim)) cargarCeldaLugares(c);
  });
}

// ===== v114: CORRECCIONES DE LOS CHOFERES (pedido del chofer, 24/11/2026: un McDonald's de Güemes que cerró hace años
// seguía en el mapa: "¿no podemos sacarlo nosotros?, agregar los que faltan y sacar lo que ya no está")
// datos/correcciones_mapa.json (lo cargo a mano con lo que avisan los choferes): "sacar" esconde el negocio del mapa de
// fondo (mismo nombre a menos de 60 m) y de los lugares útiles (por osm o nombre); "agregar" suma lugares útiles.
// (Google Maps no se puede usar para comparar: sus condiciones prohíben copiar sus datos.)
var correccionesMapa = { sacar: [], porOsm: {}, filtrosPoi: {} };
function lugarCerrado(f) {
  var p = f.properties;
  if (p.osm && correccionesMapa.porOsm[p.osm]) return true;
  if (!p.nombre || !correccionesMapa.sacar.length) return false;
  var c = f.geometry.coordinates;
  return correccionesMapa.sacar.some(function (x) {
    return x.nombre && x.nombre.toLowerCase() === String(p.nombre).toLowerCase() && L.latLng(c[1], c[0]).distanceTo([x.lat, x.lon]) < 60;
  });
}
// Filtro del mapa de fondo: los negocios (capas de "poi") con un nombre de la lista y cerca de ese lugar no se dibujan
function cuadradoAlrededor(lat, lon, m) {
  var dy = m / 110540, dx = m / (111320 * Math.cos(lat * Math.PI / 180));
  return { type: 'Polygon', coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] };
}
function esconderCerradosEnFondo() {
  if (!correccionesMapa.sacar.length || !gl.isStyleLoaded || !gl.getStyle()) return;
  var cerrado = ['any'].concat(correccionesMapa.sacar.filter(function (x) { return x.nombre; }).map(function (x) {
    return ['all', ['==', ['get', 'name'], x.nombre], ['within', cuadradoAlrededor(x.lat, x.lon, 60)]];
  }));
  if (cerrado.length < 2) return;
  (gl.getStyle().layers || []).forEach(function (l) {
    if (l['source-layer'] !== 'poi' || l.type !== 'symbol') return;
    if (!(l.id in correccionesMapa.filtrosPoi)) correccionesMapa.filtrosPoi[l.id] = l.filter || null;
    var base = correccionesMapa.filtrosPoi[l.id];
    try { gl.setFilter(l.id, base ? ['all', base, ['!', cerrado]] : ['!', cerrado]); } catch (e) { console.warn('filtro', l.id, e); }
  });
}
// cada vez que cambia el estilo (día / noche) los filtros vuelven a ser los originales
gl.on('style.load', function () { correccionesMapa.filtrosPoi = {}; esconderCerradosEnFondo(); });
bajarJSON('correcciones_mapa.json').then(function (d) {
  correccionesMapa.sacar = d.sacar || [];
  correccionesMapa.sacar.forEach(function (x) { if (x.osm) correccionesMapa.porOsm[x.osm] = x; });
  esconderCerradosEnFondo();
  // los lugares útiles que ya estaban cargados y cerraron
  var cambio = false;
  Object.keys(gruposLugares).forEach(function (t) {
    gruposLugares[t].eachLayer(function (l) { if (lugarCerrado(l.feature)) { gruposLugares[t].removeLayer(l); cantidadesLugares[t]--; cambio = true; } });
  });
  (d.agregar || []).forEach(function (x, i) {
    if (agregarLugar({ type: 'Feature', geometry: { type: 'Point', coordinates: [x.lon, x.lat] },
        properties: Object.assign({ capa: 'lugar', horario: null, telefono: null, camiones: null, extras: [],
                                    direccion: null, chofer: true }, x, { osm: 'chofer/' + (x.id || i) }) })) cambio = true;
  });
  if (cambio) { mostrarLugares(); armarPanelLugares(); }
});

// ===== v112: PRECIO DEL GASOIL (pedido del chofer, 24/11/2026: "¿no podemos sacar datos de otros lados?")
// datos/estaciones_precios.json (scripts/descargar_precios.py): lista oficial de la Secretaría de Energía (las estaciones
// informan sus precios al gobierno). Las que ya están en el mapa traen su "osm"; las que no estaban en OpenStreetMap se
// agregan como estaciones nuevas (osm 'energia/<id>'). Se muestra siempre la fecha del precio.
var precios = { porOsm: {}, listo: false };
function bajarPrecios() {
  bajarJSON('estaciones_precios.json', true).then(function (d) {
    if (!d || !d.estaciones) return;
    var nuevas = 0;
    d.estaciones.forEach(function (e) {
      var x = { lat: e[0], lon: e[1], osm: e[2], bandera: e[3], empresa: e[4], direccion: e[5], localidad: e[6],
                g2: e[7], g3: e[8], fecha: e[9], id: e[10] };
      if (x.osm) { precios.porOsm[x.osm] = x; return; }
      var k = 'energia/' + x.id;
      precios.porOsm[k] = x;
      var blanca = !x.bandera || x.bandera === 'Bandera blanca';
      if (agregarLugar({ type: 'Feature', geometry: { type: 'Point', coordinates: [x.lon, x.lat] },
          properties: { capa: 'lugar', tipo: 'combustible', nombre: blanca ? (x.empresa || 'Estación de servicio') : x.bandera,
                        marca: blanca ? 'Bandera blanca' : null,
                        direccion: [x.direccion, x.localidad].filter(Boolean).join(', ') || null, horario: null, telefono: null,
                        camiones: null, extras: x.g2 || x.g3 ? ['gasoil'] : [], osm: k, energia: true } })) nuevas++;
    });
    precios.listo = true;
    if (nuevas) { mostrarLugares(); armarPanelLugares(); }
  }, function (e) { console.warn('Sin precios del gasoil:', e); });
}
setTimeout(bajarPrecios, 1200);
function precioDe(p) {
  var x = p && p.tipo === 'combustible' ? precios.porOsm[p.osm] : null;
  return x && (x.g2 || x.g3) ? x : null;
}
function pesos(n) { return '$' + Math.round(n).toLocaleString('es-AR'); }
function diasDesde(iso) { return Math.round((Date.now() - new Date(iso + 'T12:00:00-03:00')) / 864e5); }
function htmlPrecio(x) {
  if (!x) return '';
  var partes = [];
  if (x.g2) partes.push('común <b>' + pesos(x.g2) + '</b>');
  if (x.g3) partes.push('premium <b>' + pesos(x.g3) + '</b>');
  var f = x.fecha.split('-'), dias = diasDesde(x.fecha);
  return '<div class="cartel-precio">⛽ Gasoil por litro: ' + partes.join(' · ') + '</div>' +
         '<div class="cartel-fuente">Precio que la estación informó al gobierno el ' + f[2] + '/' + f[1] + '/' + f[0] +
         (dias > 45 ? ' (hace ' + dias + ' días: puede haber cambiado)' : '') + ' · Secretaría de Energía</div>';
}
// "gasoil $2.384" para las listas (o "gasoil" si figura que tiene pero no hay precio)
function extraGasoil(p) {
  var x = precioDe(p);
  if (x && x.g2 && diasDesde(x.fecha) <= 90) return 'gasoil ' + pesos(x.g2);
  return p.extras && p.extras.indexOf('gasoil') !== -1 ? 'gasoil' : '';
}

// Lugares útiles a menos de 150 m de la ruta, con el kilómetro donde quedan (para la lista de la tarjeta)
var TIPOS_EN_RUTA = { combustible: 1, parador: 1, gomeria: 1, taller: 1, estacionamiento: 1, balanza: 1 };
function lugaresEnRuta(puntos, maxD, soloTipo) {   // v89: maxD (metros, 150 si no se dice) y soloTipo opcionales
  if (puntos.length < 2) return [];
  maxD = maxD || 150;
  var lat0 = puntos[0][0] * Math.PI / 180, kx = Math.cos(lat0) * 111320, ky = 110540, C = Math.max(500, maxD);   // cuadraditos de 500 m o más
  var acum = [0], grilla = {};
  for (var i = 1; i < puntos.length; i++) {
    var ax = puntos[i - 1][1] * kx, ay = puntos[i - 1][0] * ky, bx = puntos[i][1] * kx, by = puntos[i][0] * ky;
    acum.push(acum[i - 1] + Math.hypot(bx - ax, by - ay));
    for (var gx = Math.floor(Math.min(ax, bx) / C); gx <= Math.floor(Math.max(ax, bx) / C); gx++) {
      for (var gy = Math.floor(Math.min(ay, by) / C); gy <= Math.floor(Math.max(ay, by) / C); gy++) {
        (grilla[gx + ',' + gy] || (grilla[gx + ',' + gy] = [])).push(i);
      }
    }
  }
  var res = [];
  Object.keys(TIPOS_EN_RUTA).forEach(function (tipo) {
    if (!gruposLugares[tipo] || (soloTipo && tipo !== soloTipo)) return;
    gruposLugares[tipo].eachLayer(function (l) {
      var ll = l.getLatLng(), px = ll.lng * kx, py = ll.lat * ky, cx = Math.floor(px / C), cy = Math.floor(py / C);
      var mejor = Infinity, km = 0, visto = {};
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
        (grilla[(cx + dx) + ',' + (cy + dy)] || []).forEach(function (j) {
          if (visto[j]) return;
          visto[j] = true;
          var ax = puntos[j - 1][1] * kx, ay = puntos[j - 1][0] * ky, vx = puntos[j][1] * kx - ax, vy = puntos[j][0] * ky - ay;
          var L2 = vx * vx + vy * vy, t = L2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2)) : 0;
          var d = Math.hypot(ax + t * vx - px, ay + t * vy - py);
          if (d < mejor) { mejor = d; km = (acum[j - 1] + t * Math.sqrt(L2)) / 1000; }
        });
      }
      if (mejor <= maxD) res.push({ l: l, km: km });
    });
  });
  return res.sort(function (a, b) { return a.km - b.km; });
}

mostrarMensaje('Cargando restricciones...');
fetch('datos/zonas.json', { cache: 'no-cache' })
  .then(function (r) { if (!r.ok) throw new Error('zonas.json ' + r.status); return r.json(); })
  .then(function (indice) {
    // solo zonas con restricciones descargadas (una zona a medio bajar no se ofrece ni cuenta como revisada)
    // v86: también las que solo traen normas locales (ej. Ruta 307 a Tafí del Valle, fuera de toda ciudad)
    zonasIndice = indice.zonas.filter(function (z) { return z.limites && (z.archivo || z.normas); });
    // Zonas con muy pocas restricciones cargadas en OpenStreetMap: avisar (como Mar del Plata)
    zonasIndice.forEach(function (z) {
      var c = z.conteo || {};
      var cargadas = (c.prohibido || 0) + (c.peso || 0) + (c.altura || 0) + (c.largo || 0);
      if (!z.aviso && z.conteo && cargadas < 25) {
        z.aviso = 'En ' + z.titulo + ' casi no hay datos de restricciones: respetá la señalización.';
      }
    });
    ocultarMensaje();
    armarPanel();
    cargarZonasVisibles();
    cargarReportes();
  })
  .catch(function (e) {
    console.error(e);
    var porArchivo = location.protocol === 'file:';
    mostrarMensaje(porArchivo
      ? 'No se pueden cargar los datos abriendo el archivo con doble clic. En PowerShell, dentro de la carpeta del proyecto, escribí: python scripts/servidor_local.py  y abrí http://localhost:8000'
      : 'No pude cargar las restricciones. Revisá la conexión y recargá la página.', true);
  });

// ===== 6. Dibujo de cada restricción =====
// Los datos quedan en capas de Leaflet que NO se dibujan (sirven para revisar la ruta y para los carteles).
// Lo que se ve es una fuente de MapLibre ("restr") que se arma con el estado de cada una según tu camión;
// el color, el grosor según el zoom, el borde blanco de lo rojo y lo punteado los pone MapLibre.
function crearCapa(features) {
  return L.geoJSON({ type: 'FeatureCollection', features: features }, {
    pointToLayer: function (f, latlng) { return L.circleMarker(latlng); }
  });
}

// ¿Se dibuja? Lo que tu camión pasa (gris) solo si lo pediste en Capas; "pasás justo" siempre
function oculto(e) { return e.estado === 'si' && !e.justo && !apagadas.ver_gris; }

var ZOOM_SIN_SALIDA = 15;   // v87: las calles sin salida (miles) se ven solo de cerca, como un cartelito (antes 13)
var VACIO = { type: 'FeatureCollection', features: [] };
var fuentes = {};           // id de fuente -> datos (se vuelven a poner si cambia el mapa de fondo)
function ponerDatos(id, features) {
  fuentes[id] = { type: 'FeatureCollection', features: features };
  var f = gl.getSource(id);
  if (f) f.setData(fuentes[id]);
}

var restrPorId = {};        // número -> capa de Leaflet (para el cartel)
var pintura = { timer: null };
// v126: manejando se espera 2,5 s (los cortes en vivo y las zonas llegan de a pedazos: cada uno redibujaba todo; así se
// juntan en un solo redibujo). Sin manejar, enseguida como antes.
function pedirRepintar() {
  if (!pintura.timer) pintura.timer = setTimeout(repintar, typeof nav !== 'undefined' && nav && nav.activo ? 2500 : 60);
}
// --- Zonas agrupadas (20/11/2026, pedido del chofer: "unirlas como la zona de Mar del Plata, que no haya tantas rayas") ---
// Donde hay MUCHAS calles rojas juntas (ej. el microcentro de Buenos Aires), de lejos se dibuja una sola zona roja
// clarita y se esconden esas rayas; de cerca (zoom de MapLibre 14,5 o más) desaparece la zona y se ven las calles
// una por una (dentro de la zona puede haber calles permitidas). Es solo el dibujo: la ruta y los avisos siguen
// usando cada calle. Cómo se arma: cuadritos de 150 m; un cuadrito es "denso" si lo tocan 2 o más calles rojas
// distintas; los cuadritos densos pegados forman un grupo; si el grupo tiene 6 o más cuadritos y 8 o más calles,
// la zona es la envolvente de los puntos de esas calles dentro del grupo (más 25 m de margen).
var AGRUPAR = { celda: 150, minCeldas: 6, minCalles: 8, margen: 25, zoomCalles: 14.5 };
var zonasAgrupadas = [];
function agruparRojas(lineas) {   // lineas: [{ id, capa, coords: [[lng, lat], ...] }] (solo las rojas)
  zonasAgrupadas = [];
  if (lineas.length < AGRUPAR.minCalles) return { zonas: [], adentro: null };
  var lat0 = lineas[0].coords[0][1], kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, C = AGRUPAR.celda;
  var celdas = {};   // 'x,y' -> { ids: {}, pts: [] }
  lineas.forEach(function (l) {
    var c = l.coords;
    for (var i = 0; i < c.length; i++) {
      var a = c[i], b = c[i + 1] || c[i];
      var dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 40));
      for (var k = 0; k < (i < c.length - 1 ? n : 1); k++) {
        var x = a[0] * kx + dx * k / n, y = a[1] * ky + dy * k / n;
        var key = Math.floor(x / C) + ',' + Math.floor(y / C);
        var cel = celdas[key] || (celdas[key] = { ids: {}, n: 0, pts: [] });
        if (!cel.ids[l.id]) { cel.ids[l.id] = l; cel.n++; }
        cel.pts.push([x, y]);
      }
    }
  });
  var densas = {};
  Object.keys(celdas).forEach(function (k) { if (celdas[k].n >= 2) densas[k] = true; });
  var visto = {}, zonas = [];
  Object.keys(densas).forEach(function (k0) {
    if (visto[k0]) return;
    var grupo = [], pila = [k0];
    visto[k0] = true;
    while (pila.length) {
      var k = pila.pop(), p = k.split(','), x = +p[0], y = +p[1];
      grupo.push(k);
      for (var ix = -1; ix <= 1; ix++) for (var iy = -1; iy <= 1; iy++) {
        var v = (x + ix) + ',' + (y + iy);
        if (densas[v] && !visto[v]) { visto[v] = true; pila.push(v); }
      }
    }
    if (grupo.length < AGRUPAR.minCeldas) return;
    var ids = {}, nCalles = 0, pts = [];
    grupo.forEach(function (k) {
      var cel = celdas[k];
      Object.keys(cel.ids).forEach(function (id) { if (!ids[id]) { ids[id] = cel.ids[id]; nCalles++; } });
      pts = pts.concat(cel.pts);
    });
    if (nCalles < AGRUPAR.minCalles) return;
    var casco = envolvente(pts);
    if (casco.length < 3) return;
    // margen: cada punto se aleja 25 m del centro
    var cx = 0, cy = 0;
    casco.forEach(function (q) { cx += q[0]; cy += q[1]; });
    cx /= casco.length; cy /= casco.length;
    casco = casco.map(function (q) {
      var d = Math.hypot(q[0] - cx, q[1] - cy) || 1;
      return [q[0] + (q[0] - cx) / d * AGRUPAR.margen, q[1] + (q[1] - cy) / d * AGRUPAR.margen];
    });
    // muy alargada (una avenida larga, no un barrio): no es una zona
    var area = 0;
    for (var i = 0; i < casco.length; i++) { var a = casco[i], b = casco[(i + 1) % casco.length]; area += a[0] * b[1] - b[0] * a[1]; }
    area = Math.abs(area) / 2;
    if (area > grupo.length * C * C * 3) return;
    var cuenta = {};
    Object.keys(ids).forEach(function (id) { var c = ids[id].capa; cuenta[c] = (cuenta[c] || 0) + 1; });
    zonas.push({ casco: casco, anillo: casco.concat([casco[0]]).map(function (q) { return [q[0] / kx, q[1] / ky]; }),
                 calles: nCalles, cuenta: cuenta });
  });
  zonasAgrupadas = zonas;
  return { zonas: zonas, adentro: function (lng, lat) {
    var x = lng * kx, y = lat * ky;
    for (var z = 0; z < zonas.length; z++) if (dentroConvexo(zonas[z].casco, x, y)) return z;
    return -1;
  } };
}
// envolvente convexa (cadena monótona), puntos [x, y] en metros
function envolvente(pts) {
  pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
  if (pts.length < 3) return pts;
  function cruz(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
  var abajo = [], arriba = [];
  pts.forEach(function (p) {
    while (abajo.length >= 2 && cruz(abajo[abajo.length - 2], abajo[abajo.length - 1], p) <= 0) abajo.pop();
    abajo.push(p);
  });
  for (var i = pts.length - 1; i >= 0; i--) {
    var p = pts[i];
    while (arriba.length >= 2 && cruz(arriba[arriba.length - 2], arriba[arriba.length - 1], p) <= 0) arriba.pop();
    arriba.push(p);
  }
  abajo.pop(); arriba.pop();
  return abajo.concat(arriba);
}
function dentroConvexo(casco, x, y) {   // casco en sentido antihorario
  for (var i = 0; i < casco.length; i++) {
    var a = casco[i], b = casco[(i + 1) % casco.length];
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}
// Parte una línea en pedazos de adentro / afuera de las zonas (para dibujar: lo de adentro se ve solo de cerca)
function partirLinea(coords, adentro) {
  var piezas = [], actual = null, estado = null;
  for (var i = 0; i < coords.length - 1; i++) {
    var a = coords[i], b = coords[i + 1];
    var dentro = adentro((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) >= 0;
    if (dentro !== estado) { if (actual) piezas.push({ ag: estado, coords: actual }); actual = [a]; estado = dentro; }
    actual.push(b);
  }
  if (actual) piezas.push({ ag: estado, coords: actual });
  return piezas;
}
function repintar() {
  clearTimeout(pintura.timer);
  pintura.timer = null;
  if (feriados && feriados.lista.length) dibujarFeriados();   // v91: depende del peso del camión (feriados se define más abajo)
  var feats = [], rojas = [];
  restrPorId = {};
  CAPAS.forEach(function (c) {
    if (apagadas[c.id] || !grupos[c.id]) return;
    grupos[c.id].eachLayer(function (l) {
      var f = l.feature, ev = evaluar(f.properties), id = L.stamp(l);
      restrPorId[id] = l;
      var props = { id: id, e: ev.estado, ve: oculto(ev) ? 0 : 1, ss: c.id === 'sin_salida' ? 1 : 0,
                    pt: c.forma === 'punteada' || (c.id === 'corte' && ev.estado !== 'no') ? 1 : 0 };
      var g = f.geometry;
      // calles rojas (no cortes en vivo): candidatas a juntarse en una zona
      if (ev.estado === 'no' && c.id !== 'corte' && g && (g.type === 'LineString' || g.type === 'MultiLineString')) {
        (g.type === 'LineString' ? [g.coordinates] : g.coordinates).forEach(function (cs) {
          if (cs.length > 1) rojas.push({ id: id, capa: f.properties.capa, coords: cs, props: props });
        });
        return;
      }
      feats.push({ type: 'Feature', geometry: g, properties: props });
    });
  });
  var ag = agruparRojas(rojas);
  rojas.forEach(function (r) {
    var piezas = ag.zonas.length ? partirLinea(r.coords, ag.adentro) : [{ ag: false, coords: r.coords }];
    piezas.forEach(function (pz) {
      feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pz.coords },
                   properties: pz.ag ? L.extend({ ag: 1 }, r.props) : r.props });
    });
  });
  ag.zonas.forEach(function (z, i) {
    feats.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [z.anillo] },
                 properties: { id: -1 - i, zg: i, e: 'no', ve: 1, ss: 0, pt: 0 } });
  });
  ponerDatos('restr', feats);
}
function ponerRojosArriba() { pedirRepintar(); }   // (lo rojo ya va siempre arriba)
// cuando llegan datos nuevos (una zona, el país, cortes en vivo) se vuelve a armar, una vez por tanda
Object.keys(grupos).forEach(function (id) {
  grupos[id].on('layeradd', pedirRepintar);
  grupos[id].on('layerremove', pedirRepintar);
});

// Capas de MapLibre propias. Se ponen al cargar el estilo (y de nuevo si cambia, por ejemplo al de respaldo).
// Las líneas van DEBAJO de los nombres de las calles del fondo (así se leen); puntos e íconos, arriba de todo.
var GEO_LINEAS = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
var GEO_PUNTOS = ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]];
var GEO_AREAS = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
var COLOR_ESTADO = ['match', ['get', 'e'], 'no', COLORES.no, 'si', COLORES.si, 'sin_dato', COLORES.sin_dato, COLORES.aviso];
function es(campo, valor) { return ['==', ['get', campo], valor]; }
// grosor como antes: finas de lejos, gruesas de cerca (zoom de MapLibre = el de antes menos uno)
function grosorZoom(suma, minimo) {
  var m = minimo || 0;
  return ['interpolate', ['linear'], ['zoom'], 10, Math.max(m, 1.5 + suma), 11, Math.max(m, 2 + suma),
          12, Math.max(m, 3 + suma), 13, Math.max(m, 4 + suma), 14, Math.max(m, 5 + suma)];
}
function radioZoom() {
  var paso = function (r) { return ['case', es('e', 'no'), r + 0.5, r]; };
  return ['interpolate', ['linear'], ['zoom'], 10, paso(2), 11, paso(2.5), 12, paso(4), 13, paso(5.5), 14, paso(7.5)];
}
function ponerCapasPropias() {
  if (gl.getSource('restr')) return;
  ponerRelieveYSatelite();   // v98: relieve y satélite (debajo de las calles)
  var nombres = gl.getStyle().layers.filter(function (l) { return l.type === 'symbol'; })[0];
  var debajo = nombres ? nombres.id : undefined;
  ['red', 'ruta', 'ruta-letras', 'curvas', 'maniobra', 'puentes3d', 'peajes3d', 'peajes', 'restr', 'feriados', 'precision', 'trenes', 'negocios', 'lugares', 'controles', 'reportes'].forEach(function (id) {
    var op = { type: 'geojson', data: fuentes[id] || VACIO, tolerance: 0.4, buffer: 32 };
    if (id === 'ruta') op.lineMetrics = true;   // v105: para pintar de gris lo ya recorrido (line-progress)
    gl.addSource(id, op);
  });
  var redondo = { 'line-cap': 'round', 'line-join': 'round' };
  // v94: modo viaje (navegando): edificios en 3D (solo de cerca) debajo de todo lo nuestro
  if (gl.getSource('openmaptiles')) {
    gl.addLayer({ id: 'viaje-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 15,
                  filter: ['!', ['has', 'hide_3d']], layout: { visibility: 'none' },
                  paint: { 'fill-extrusion-color': fondo.oscuro ? '#2f3b50' : '#dfe5ee',
                           'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, ['get', 'render_height']],
                           'fill-extrusion-base': ['get', 'render_min_height'], 'fill-extrusion-opacity': 0.88 } }, debajo);
  }
  [
    // v103: puentes y peajes en 3D (de cerca)
    { id: 'puentes-sombra', type: 'fill', source: 'puentes3d', minzoom: 14.7, filter: es('t', 'sombra'),
      paint: { 'fill-color': '#0b1a33', 'fill-opacity': 0.16 } },
    { id: 'puentes-3d', type: 'fill-extrusion', source: 'puentes3d', minzoom: 14.7, filter: ['!=', ['get', 't'], 'sombra'],
      paint: { 'fill-extrusion-color': ['match', ['get', 't'], 'tablero', ['case', ['==', ['get', 'ruta'], 1], '#1a6dff', '#b4bcc6'],
                                        'baranda', '#f3f5f8', 'pilar', '#7d8792', '#b4bcc6'],
               'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'] } },
    { id: 'peajes-sombra', type: 'fill', source: 'peajes3d', minzoom: 14, filter: es('t', 'p-sombra'),
      paint: { 'fill-color': '#0b1a33', 'fill-opacity': 0.14 } },
    { id: 'peajes-3d', type: 'fill-extrusion', source: 'peajes3d', minzoom: 14, filter: ['!=', ['get', 't'], 'p-sombra'],
      paint: { 'fill-extrusion-color': ['match', ['get', 't'], 'p-techo', '#1f5fbf', 'p-techo-arriba', '#f4f6f9', 'p-pilar', '#9aa3ad',
                                        'p-isla', '#f2c94c', 'p-cabina', '#eef2f6', '#c3c9d1'],
               'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'] } },
    { id: 'red-pesada', type: 'line', source: 'red', layout: redondo,
      paint: { 'line-color': '#2e7d32', 'line-opacity': 0.5, 'line-width': ['step', ['zoom'], 2, 12, 4, 14, 7] } },
    { id: 'ruta-alt-borde', type: 'line', source: 'ruta', filter: es('t', 'alt'), layout: redondo,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.8, 'line-width': 9 } },
    { id: 'ruta-alt', type: 'line', source: 'ruta', filter: es('t', 'alt'), layout: redondo,
      paint: { 'line-color': '#7b8794', 'line-opacity': 0.85, 'line-width': 5 } },
    { id: 'ruta-brillo', type: 'line', source: 'ruta', filter: es('t', 'p'), layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#2f8bff', 'line-opacity': 0.45, 'line-blur': 10, 'line-width': 30 } },
    { id: 'ruta-borde', type: 'line', source: 'ruta', filter: es('t', 'p'), layout: redondo,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': 11 } },
    { id: 'ruta-linea', type: 'line', source: 'ruta', filter: es('t', 'p'), layout: redondo,
      paint: { 'line-color': '#1565c0', 'line-opacity': 0.85, 'line-width': 7 } },
    { id: 'ruta-centro', type: 'line', source: 'ruta', filter: es('t', 'p'), layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#9fd0ff', 'line-opacity': 0.9, 'line-width': 3 } },
    // v107: letras A, B, C de las opciones (tocar = elegir esa)
    { id: 'ruta-letras', type: 'symbol', source: 'ruta-letras',
      layout: { 'icon-image': ['concat', 'ic-letra-', ['get', 'letra'], '-', ['to-string', ['get', 'el']]],
                'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'el'] } },
    // v95: el próximo giro dibujado sobre la ruta (flecha blanca, como Google Maps)
    { id: 'maniobra-borde', type: 'line', source: 'maniobra', filter: es('t', 'l'), layout: redondo,
      paint: { 'line-color': '#0b3d91', 'line-width': 13 } },
    { id: 'maniobra-linea', type: 'line', source: 'maniobra', filter: es('t', 'l'), layout: redondo,
      paint: { 'line-color': '#ffffff', 'line-width': 8 } },
    // v101: flecha 3D del próximo giro, flotando arriba de la calle (como Google Maps): sombra en el piso, borde azul y
    // la flecha blanca encima. Es UNA figura que cambia solo cuando cambia el giro (liviano)
    { id: 'maniobra-sombra', type: 'fill', source: 'maniobra', minzoom: 13, filter: es('t', 's'),
      paint: { 'fill-color': '#0b1a33', 'fill-opacity': 0.22 } },
    { id: 'maniobra-3d-borde', type: 'fill-extrusion', source: 'maniobra', minzoom: 13, filter: es('t', 'fb'),
      paint: { 'fill-extrusion-color': '#1452c9', 'fill-extrusion-base': 3, 'fill-extrusion-height': 5, 'fill-extrusion-opacity': 0.95 } },
    { id: 'maniobra-3d', type: 'fill-extrusion', source: 'maniobra', minzoom: 13, filter: es('t', 'f'),
      paint: { 'fill-extrusion-color': '#ffffff', 'fill-extrusion-base': 5, 'fill-extrusion-height': 7.5, 'fill-extrusion-opacity': 0.95 } },
    // zonas agrupadas (muchas calles rojas juntas): solo de lejos
    { id: 'r-agrupada', type: 'fill', source: 'restr', maxzoom: AGRUPAR.zoomCalles, filter: ['all', GEO_AREAS, ['has', 'zg']],
      paint: { 'fill-color': COLORES.no, 'fill-opacity': 0.14 } },
    { id: 'r-agrupada-borde', type: 'line', source: 'restr', maxzoom: AGRUPAR.zoomCalles, filter: ['all', GEO_AREAS, ['has', 'zg']],
      paint: { 'line-color': COLORES.no, 'line-width': grosorZoom(0), 'line-opacity': 0.9 } },
    { id: 'r-zona', type: 'fill', source: 'restr', filter: ['all', GEO_AREAS, es('ve', 1), ['!', ['has', 'zg']]],
      paint: { 'fill-color': COLOR_ESTADO, 'fill-opacity': ['case', es('e', 'si'), 0.04, 0.12] } },
    { id: 'r-zona-borde', type: 'line', source: 'restr', filter: ['all', GEO_AREAS, es('ve', 1), ['!', ['has', 'zg']]],
      paint: { 'line-color': COLOR_ESTADO, 'line-width': grosorZoom(0) } },
    { id: 'r-gris', type: 'line', source: 'restr', filter: ['all', GEO_LINEAS, es('ve', 1), es('e', 'si')], layout: redondo,
      paint: { 'line-color': COLORES.si, 'line-opacity': 0.5, 'line-width': grosorZoom(-1, 1) } },
    { id: 'r-amarillo', type: 'line', source: 'restr', filter: ['all', GEO_LINEAS, es('ve', 1), es('e', 'sin_dato'), es('pt', 0)],
      layout: redondo,
      paint: { 'line-color': COLORES.sin_dato, 'line-width': grosorZoom(0),
               'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.75, 13, 0.95] } },
    { id: 'r-amarillo-punteado', type: 'line', source: 'restr',
      filter: ['all', GEO_LINEAS, es('ve', 1), es('e', 'sin_dato'), es('pt', 1)],
      paint: { 'line-color': COLORES.sin_dato, 'line-width': grosorZoom(0), 'line-dasharray': [2, 1.5],
               'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.75, 13, 0.95] } },
    { id: 'r-rojo-borde', type: 'line', source: 'restr', filter: ['all', GEO_LINEAS, es('e', 'no'), ['!=', ['get', 'ag'], 1]], layout: redondo,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': grosorZoom(5.5) } },
    { id: 'r-rojo', type: 'line', source: 'restr', filter: ['all', GEO_LINEAS, es('e', 'no'), ['!=', ['get', 'ag'], 1]], layout: redondo,
      paint: { 'line-color': COLORES.no, 'line-width': grosorZoom(1.5) } },
    // las calles de adentro de una zona agrupada: solo de cerca
    { id: 'r-rojo-ag-borde', type: 'line', source: 'restr', minzoom: AGRUPAR.zoomCalles, filter: ['all', GEO_LINEAS, es('ag', 1)], layout: redondo,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': grosorZoom(5.5) } },
    { id: 'r-rojo-ag', type: 'line', source: 'restr', minzoom: AGRUPAR.zoomCalles, filter: ['all', GEO_LINEAS, es('ag', 1)], layout: redondo,
      paint: { 'line-color': COLORES.no, 'line-width': grosorZoom(1.5) } },
    // v91: rutas con restricción por feriado (rojo punteado mientras rige; naranja si empieza en las próximas 24 h)
    { id: 'feriado-borde', type: 'line', source: 'feriados', layout: redondo,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5, 10, 8, 14, 12] } },
    { id: 'feriado', type: 'line', source: 'feriados',
      paint: { 'line-color': ['case', es('e', 'ahora'), COLORES.no, '#ef6c00'], 'line-dasharray': [2, 1.2],
               'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3, 10, 5, 14, 8] } }
  ].forEach(function (c) { gl.addLayer(c, debajo); });
  [
    { id: 'r-sin-salida', type: 'symbol', source: 'restr', minzoom: ZOOM_SIN_SALIDA - 1,
      filter: ['all', GEO_PUNTOS, es('ss', 1)],
      layout: { 'icon-image': 'ic-sin-salida', 'icon-allow-overlap': false, 'icon-padding': 2,
                'icon-size': ['interpolate', ['linear'], ['zoom'], ZOOM_SIN_SALIDA - 1, 0.6, 16, 0.8, 18, 1] } },
    { id: 'r-puntos', type: 'circle', source: 'restr', filter: ['all', GEO_PUNTOS, es('ss', 0), es('ve', 1)],
      paint: { 'circle-color': COLOR_ESTADO, 'circle-radius': radioZoom(), 'circle-stroke-color': '#ffffff',
               'circle-stroke-width': ['step', ['zoom'], 0.5, 12, 1, 14, 2],
               'circle-opacity': ['case', es('e', 'si'), 0.6, 0.95] } },
    { id: 'maniobra-punta', type: 'symbol', source: 'maniobra', filter: es('t', 'p'),
      layout: { 'icon-image': 'ic-punta', 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map',
                'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': 1.1 } },
    { id: 'precision-area', type: 'fill', source: 'precision', paint: { 'fill-color': '#1a73e8', 'fill-opacity': 0.12 } },
    { id: 'precision-borde', type: 'line', source: 'precision', paint: { 'line-color': '#1a73e8', 'line-opacity': 0.4, 'line-width': 1 } },
    // de lejos: solo los que entran sin taparse y con lugar alrededor (MapLibre esconde los que se pisan; en una ciudad
    // quedan pocos, en la ruta casi todos), un poco más chicos
    // v123: negocios de Overture (McDonald's, farmacias...) que no están en el mapa de fondo; solo de cerca
    // los importantes (comida, estaciones, farmacias, hoteles, bancos...) desde zoom 15,5; los demás negocios recién bien de cerca
    // (los "otros" van primero = debajo: en MapLibre la capa de arriba gana el lugar cuando dos íconos se pisan)
    capaNegocios('negocios-otros', ['==', ['get', 'ic'], 'ic-n-tienda'], 17.6),
    capaNegocios('negocios', ['!=', ['get', 'ic'], 'ic-n-tienda'], ZOOM_NEGOCIOS_GL),
    { id: 'lugares-lejos', type: 'symbol', source: 'lugares', minzoom: ZOOM_LUGARES_LEJOS - 1, maxzoom: ZOOM_LUGARES - 1,
      layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': false, 'icon-padding': 16, 'symbol-sort-key': ['get', 'pr'],
                'icon-size': ['interpolate', ['linear'], ['zoom'], ZOOM_LUGARES_LEJOS - 1, 0.8, ZOOM_LUGARES - 1, 0.95] } },
    { id: 'lugares', type: 'symbol', source: 'lugares', minzoom: ZOOM_LUGARES - 1,
      layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
                'icon-size': ['interpolate', ['linear'], ['zoom'], ZOOM_LUGARES - 1, 1, 15, 1.15] } },
    // v108: curvas peligrosas del camino elegido (rombo amarillo con la flecha)
    { id: 'curvas', type: 'symbol', source: 'curvas', minzoom: 8,
      layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': ['step', ['zoom'], false, 13, true], 'icon-padding': 2,
                'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 13, 0.85, 16, 1] } },
    // v105: pasos a nivel (cruz de San Andrés); de lejos, solo los que entran sin taparse
    { id: 'trenes', type: 'symbol', source: 'trenes', minzoom: 11,
      layout: { 'icon-image': 'ic-tren', 'icon-allow-overlap': ['step', ['zoom'], false, 15, true], 'icon-padding': 4,
                'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.55, 14, 0.8, 16, 1] } },
    { id: 'peajes-icono', type: 'symbol', source: 'peajes', minzoom: 9,
      layout: { 'icon-image': 'ic-peaje', 'icon-allow-overlap': false, 'icon-padding': 6,
                'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 14, 1] } },
    { id: 'reportes', type: 'symbol', source: 'reportes',
      layout: { 'icon-image': 'ic-reporte', 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
    { id: 'controles', type: 'symbol', source: 'controles', minzoom: ZOOM_CONTROLES - 1, filter: ['!=', ['get', 'r'], 1],
      layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
    // radares y cámaras: en las ciudades hay muchos; de lejos se ven los que entran sin taparse
    { id: 'radares-lejos', type: 'symbol', source: 'controles', minzoom: ZOOM_CONTROLES, maxzoom: 13, filter: ['==', ['get', 'r'], 1],
      layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': false, 'icon-padding': 12,
                'icon-size': ['interpolate', ['linear'], ['zoom'], ZOOM_CONTROLES, 0.75, 13, 0.95] } },
    { id: 'radares', type: 'symbol', source: 'controles', minzoom: 13, filter: ['==', ['get', 'r'], 1],
      layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } }
  ].forEach(function (c) { gl.addLayer(c); });
  gl.moveLayer('ruta-letras');   // v107: las letras A, B, C arriba de todo (si no, las tapaban los radares)
  ponerVisibilidad();
  ponerCielo();
  if (typeof nav !== 'undefined' && nav.activo) ponerModoViaje(true);   // cambió el mapa (de día a noche) navegando
}
// v95: cielo y bruma en el horizonte (MapLibre los dibuja solo con el mapa muy inclinado, o sea navegando)
function ponerCielo() {
  if (!gl.setSky) return;
  try {
    gl.setSky(fondo.oscuro
      ? { 'sky-color': '#0a1324', 'horizon-color': '#29406b', 'fog-color': '#1b2638', 'sky-horizon-blend': 0.6,
          'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75, 'atmosphere-blend': 0 }
      : { 'sky-color': '#3d8fe8', 'horizon-color': '#d6e9ff', 'fog-color': '#eef4fb', 'sky-horizon-blend': 0.55,
          'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75, 'atmosphere-blend': 0 });
  } catch (e) { /* MapLibre viejo: sin cielo */ }
}
gl.on('style.load', ponerCapasPropias);
// v94: "modo viaje" al tocar Ir: edificios en 3D, ruta más gruesa y con brillo (se ve de lejos sobre el mapa inclinado)
function ponerModoViaje(prender) {
  if (!gl.getLayer('ruta-linea')) return;
  ['viaje-3d', 'ruta-brillo', 'ruta-centro'].forEach(function (id) {
    // (v124: en modo liviano, sin edificios en 3D)
    if (gl.getLayer(id)) gl.setLayoutProperty(id, 'visibility', prender && !(modoLiviano && id === 'viaje-3d') ? 'visible' : 'none');
  });
  // v124: + los cartelitos de calle sin salida (manejando por la ruta llenaban la pantalla; el aviso de "tu destino
  // está en una sin salida" sigue)
  // y los negocios chicos del mapa de fondo (kioscos, ropa...: de cerca tapaban la ruta; estaciones, hospitales y los
  // importantes siguen)
  ['ruta-alt', 'ruta-alt-borde', 'ruta-letras', 'r-sin-salida', 'poi_r20'].forEach(function (id) {   // v107: navegando, solo el camino elegido
    if (gl.getLayer(id)) gl.setLayoutProperty(id, 'visibility', prender ? 'none' : 'visible');
  });
  gl.setPaintProperty('ruta-linea', 'line-width', prender ? 12 : 7);
  gl.setPaintProperty('ruta-borde', 'line-width', prender ? 18 : 11);
  gl.setPaintProperty('ruta-linea', 'line-color', prender ? '#1a6dff' : '#1565c0');
  gl.setPaintProperty('ruta-linea', 'line-opacity', prender ? 1 : 0.85);
  if (prender) { pintado.frac = -1; if (nav.recorrido != null) pintarRecorrido(anim.mDisp != null ? anim.mDisp : nav.recorrido, true); }
  else quitarRecorrido();
}

// Capas que se prenden y apagan enteras desde "Qué mostrar"
function ponerVisibilidad() {
  [['controles', 'controles'], ['radares', 'controles'], ['radares-lejos', 'controles'], ['reportes', 'reportes'], ['trenes', 'trenes'],
   ['red-pesada', 'red_pesada']].forEach(function (x) {
    if (gl.getLayer(x[0])) gl.setLayoutProperty(x[0], 'visibility', apagadas[x[1]] ? 'none' : 'visible');
  });
}

// ===== 7. Cartel al tocar =====
function abrirCartelRestriccion(l, ll) {
  var p = l.feature.properties;
  ll = ll || (l.getLatLng ? l.getLatLng() : l.getBounds().getCenter());
  function contenido() { return armarCartel(p) + botonReportar(ll, describirRestriccion(p)); }
  var c = abrirCartel(ll, contenido());
  // un corte en vivo: entre qué calles es (se pide al tocarlo)
  if (p.capa === 'corte') detalleCorteAlAbrir(p, function () { if (cartel === c) c.setHTML(contenido()); });
}
// Cartel de una zona agrupada (muchas calles rojas juntas)
var NOMBRES_AGRUPADA = { prohibido: 'prohibidas para camiones', peso: 'con límite de peso', altura: 'con paso bajo',
                         largo: 'con límite de largo', ancho: 'angostas', barrera: 'con barrera', obra: 'en obra' };
function abrirCartelAgrupada(i, ll) {
  var z = zonasAgrupadas[i];
  if (!z) return;
  var detalle = Object.keys(z.cuenta).sort(function (a, b) { return z.cuenta[b] - z.cuenta[a]; }).map(function (c) {
    return z.cuenta[c] + ' ' + (NOMBRES_AGRUPADA[c] || c);
  }).join(' · ');
  var div = document.createElement('div');
  div.innerHTML = '<div class="cartel-tipo">Zona con muchas calles prohibidas</div>' +
    '<div class="cartel-valor">' + z.calles + ' calles donde tu camión NO pasa</div>' +
    '<div class="veredicto no">Evitá esta zona con el camión<small>' + esc(detalle) + '</small></div>' +
    '<div class="cartel-detalle">De lejos se muestran juntas para que el mapa se vea más limpio. Acercá el mapa para ver ' +
    'cuáles son: alguna calle de adentro puede estar permitida.</div>' +
    '<div class="cartel-fila"><button type="button" class="cartel-boton-chico">🔍 Acercar y ver las calles</button></div>' +
    '<div class="cartel-fuente">Fuente: OpenStreetMap</div>';
  div.querySelector('button').addEventListener('click', function () {
    cerrarCartel();
    gl.easeTo({ center: [ll.lng, ll.lat], zoom: Math.max(gl.getZoom(), AGRUPAR.zoomCalles + 0.6) });
  });
  abrirCartel(ll, div);
}
// Lo que marca un aviso de la ruta (una restricción o un reporte)
function abrirCartelDeCapa(l, ll) {
  if (!l || !l.feature) return;
  if (l.feature.properties.capa) abrirCartelRestriccion(l, ll);
  else abrirCartel(ll || l.getLatLng(), armarCartelReporte(l.feature.properties));
}

function armarCartel(p) {
  var html = '<div class="cartel-tipo">' + esc(p.titulo) + '</div>';
  html += '<div class="cartel-valor">' + esc(textoValor(p)) + '</div>';
  if (p.calle) html += '<div class="cartel-calle">' + esc(p.calle) + '</div>';
  html += veredicto(p);
  if (p.detalle) html += '<div class="cartel-detalle">' + esc(p.detalle) + '</div>';
  html += '<div class="cartel-fuente">Fuente: ' + esc(p.fuente || 'OpenStreetMap');
  if (p.fuente_url) {
    html += ' · <a href="' + esc(p.fuente_url) + '" target="_blank" rel="noopener">ver la norma</a>';
  } else if (p.osm) {
    html += ' · <a href="https://www.openstreetmap.org/' + encodeURI(p.osm) +
            '" target="_blank" rel="noopener">ver en OpenStreetMap</a>';
  }
  html += '</div>';
  return html;
}

function veredicto(p) {
  var e = evaluar(p);
  var titulo, nota = '';
  if (p.capa === 'prohibido' && e.estado === 'si') {
    titulo = 'PASÁS';
    nota = 'La prohibición es para camiones de más de ' + toneladas(p.peso_desde) + ' y el tuyo pesa ' + toneladas(camion.peso) + '.';
  } else if (p.capa === 'prohibido' && e.soloAviso) {   // v127
    titulo = 'PODÉS PASAR, pero ojo: zona con horarios y permiso';
    nota = 'Para cargar o descargar acá hay horarios y, según el peso, permiso municipal. Mirá el detalle abajo.';
  } else if (p.capa === 'prohibido' && e.fueraDeHorario) {
    titulo = 'AHORA PODÉS PASAR, pero ojo con el horario';
    nota = 'Prohibido para camiones grandes ' + (horarioDe(p) || {}).texto + '. Fijate a qué hora vas a pasar.';
  } else if (p.capa === 'prohibido' && e.estado === 'sin_dato') {
    titulo = 'OJO: muy difícil para camiones';
    nota = 'Es imposible para camiones de más de ' + metros(p.largo_desde) + '. El tuyo mide ' + metros(camion.largo) +
           ': puede ser que pases, verificá antes de entrar.';
  } else if (p.capa === 'prohibido') {
    titulo = p.largo_desde ? 'NO PASÁS: imposible para tu camión' : p.horario ? 'NO PODÉS CIRCULAR AHORA' :
             p.permiso ? 'NO ENTRES sin permiso municipal' : 'NO PODÉS CIRCULAR: prohibido para camiones';
    if (p.permiso) nota = 'Solo con permiso de la Municipalidad para cargar o descargar, y en el horario permitido.';
    if (p.peso_desde && camion) nota = 'Es para camiones de más de ' + toneladas(p.peso_desde) + ' y el tuyo pesa ' + toneladas(camion.peso) + '.';
    if (p.largo_desde && camion) nota = 'Es para camiones de más de ' + metros(p.largo_desde) + ' y el tuyo mide ' + metros(camion.largo) + '.';
    if (p.horario) nota = 'Prohibido ' + (horarioDe(p) || {}).texto + (nota ? '. ' + nota : '.');
  } else if (p.capa === 'barrera') {
    titulo = e.estado === 'no' ? 'NO PASÁS: la calle está cortada para vehículos' : 'OJO: puede estar cerrado';
    nota = e.estado === 'no' ? 'Según el mapa hay ' + String(p.titulo || 'una barrera').toLowerCase() + ' en la calle: no pasan autos ni camiones.'
                             : 'Hay un portón o barrera: puede estar cerrado o ser solo para algunos vehículos.';
  } else if (p.capa === 'obra') {
    titulo = 'OJO: calle en obra según el mapa';
    nota = 'Puede estar cortada, o la obra ya puede haber terminado. Verificá en el lugar.';
  } else if (p.capa === 'corte') {
    titulo = e.estado === 'no' ? 'NO PASÁS: calle cortada AHORA' : 'OJO: ' + String(p.titulo).toLowerCase() + ' ahora';
    nota = e.estado === 'no' ? 'Según TomTom (en vivo) la calle está cortada. La ruta la esquiva.'
                             : 'Según TomTom (en vivo). Puede haber demoras o un carril menos: verificá en el lugar.';
  } else if (e.calzada) {
    titulo = e.estado === 'no' ? 'NO PASÁS: calle demasiado angosta' : 'CALLE ANGOSTA: verificá';
    nota = 'La calle mide ' + metros(e.limite) + ' de ancho y tu camión ' + metros(e.valor) +
           (e.estado === 'no' ? '. No queda lugar para pasar.' : '. Pasa justo: cuidado con los espejos y los autos estacionados.');
  } else if (e.estado === 'aviso') {
    titulo = 'OJO: no tiene salida';
    nota = 'No entres si no tenés lugar para dar la vuelta.';
  } else if (!camion) {
    e.estado = 'sin_dato';
    titulo = 'Cargá las medidas de tu camión para saber si pasás';
  } else if (e.estado === 'sin_dato') {
    titulo = 'NO SE SABE si pasás';
    nota = 'Falta el dato en el mapa. Verificá la señalización en el lugar.';
  } else {
    var dice = { altura: 'mide de alto', peso: 'pesa', largo: 'mide de largo', ancho: 'mide de ancho' }[e.medida];
    var fmt = e.medida === 'peso' ? toneladas : metros;
    if (e.estado === 'no') {
      titulo = 'NO PASÁS';
      nota = 'Tu camión ' + dice + ' ' + fmt(e.valor) + ' y el límite es ' + fmt(e.limite) + '.';
    } else if (e.justo) {
      titulo = 'PASÁS JUSTO';
      nota = 'Tu camión ' + dice + ' ' + fmt(e.valor) + ', igual que el límite. ' +
             'Andá despacio y fijate la señalización.';
    } else {
      var sobra = e.limite - e.valor;
      titulo = 'PASÁS';
      nota = 'Tu camión ' + dice + ' ' + fmt(e.valor) + '. Te sobran ' + fmt(sobra) + '.';
      if (e.medida === 'altura' && sobra < 0.1) nota += ' Muy justo: andá despacio y mirá la señalización.';
    }
  }
  return '<div class="veredicto ' + e.estado + '">' + esc(titulo) +
         (nota ? '<small>' + esc(nota) + '</small>' : '') + '</div>';
}

function textoValor(p) {
  switch (p.capa) {
    case 'altura':
      return p.limite != null ? 'Altura máxima ' + metros(p.limite) : sinDato(p.limite_texto, 'altura');
    case 'largo':
      return p.limite != null ? 'Largo máximo ' + metros(p.limite) : sinDato(p.limite_texto, 'largo');
    case 'peso':
      return p.limite != null ? 'Peso máximo ' + toneladas(p.limite) : sinDato(p.limite_texto, 'peso');
    case 'prohibido':
      if (p.horario) return 'Camiones grandes: prohibido ' + (horarioDe(p) || {}).texto;
      if (p.permiso) return 'Camiones solo con permiso municipal';
      if (p.peso_desde) return 'Prohibido camiones de más de ' + toneladas(p.peso_desde);
      if (p.largo_desde) return 'Imposible para camiones de más de ' + metros(p.largo_desde);
      return 'Prohibido el paso de camiones';
    case 'verificar':
    case 'verificar_autopista':
      return 'Sin altura cargada';
    case 'sin_salida':
      return 'Calle sin salida';
    case 'ancho':
      if (p.limite == null) return sinDato(p.limite_texto, 'ancho');
      return (p.calzada ? 'Calle angosta: mide ' : 'Ancho máximo ') + metros(p.limite);
    case 'barrera':
      return p.bloquea ? 'Cortan la calle' : 'Puede estar cerrado';
    case 'obra':
      return 'Puede estar cortada';
    case 'corte':
      return p.hasta ? 'Hasta el ' + fechaHora(p.hasta) : 'En este momento';
  }
  return '';
}

// Cuando el mapa tiene un texto en vez de un número
function sinDato(texto, que) {
  if (!texto) return 'Sin dato de ' + que;
  var t = String(texto).toLowerCase();
  if (t.indexOf('below_default') !== -1) return 'Más bajo de lo normal, sin número';
  if (t.indexOf('default') !== -1) return 'Sin ' + que + ' señalizada';
  if (t === 'none') return 'Sin límite señalizado';
  return 'Dato no claro ("' + texto + '")';
}

// ===== 7b. Lugares útiles (gomerías, talleres, estaciones de servicio...) =====
// Los datos en capas de Leaflet sin dibujar; en el mapa, una capa de íconos de MapLibre (se ven solo de cerca)
function crearCapaLugares(features) {
  return L.geoJSON({ type: 'FeatureCollection', features: features }, {
    pointToLayer: function (f, latlng) { return L.circleMarker(latlng); }
  });
}

var lugarPorId = {};
var PRIORIDAD_LUGAR = { gomeria: 1, taller: 2, parador: 2, estacionamiento: 3, balanza: 4, combustible: 5, ducha: 6 };
// Pone en el mapa los tipos prendidos (de lejos no se ven: lo maneja MapLibre con el zoom mínimo de la capa)
function mostrarLugares() {
  var feats = [];
  lugarPorId = {};
  LUGARES.forEach(function (t) {
    if (!lugaresPrendidos[t.id] || !gruposLugares[t.id]) return;
    gruposLugares[t.id].eachLayer(function (l) {
      var id = L.stamp(l);
      lugarPorId[id] = l;
      var p = l.feature.properties;
      // de lejos, cuando no entran todos, ganan los de menor número
      var pr = PRIORIDAD_LUGAR[t.id] != null ? PRIORIDAD_LUGAR[t.id] : 5;
      if (p.camiones) pr -= 2;
      if (p.overture) pr += 3;   // v115: sin verificar: de lejos ganan los de OpenStreetMap
      feats.push({ type: 'Feature', geometry: l.feature.geometry, properties: { k: 'l', id: id, ic: 'ic-l-' + t.id, pr: pr } });
    });
  });
  ponerDatos('lugares', feats);
}
function abrirCartelLugar(l) {
  var f = l.feature, p = f.properties, tipo = LUGAR_POR_ID[p.tipo], ll = l.getLatLng();
  abrirCartel(ll, armarCartelLugar(f, l) + botonReportar(ll, tipo.uno + (p.nombre ? ' ' + p.nombre : '') + ' (' + p.osm + ')'));
  completarDetalles(p.osm, p.tipo);
}

// --- Más detalles de un lugar (pedido del chofer, 20/11/2026: "tocar donde dice gomería o YPF y que te dé detalles") ---
// Lo que no viene en nuestros archivos (combustibles, servicios, formas de pago, página web...) se pide a OpenStreetMap
// al abrir el cartel, de a un lugar por vez (y queda guardado mientras la página esté abierta).
var detallesOSM = {};
function bajarDetallesOSM(osm) {
  if (!/^(node|way|relation)\/\d+$/.test(osm || '')) return Promise.resolve(null);
  if (!detallesOSM[osm]) {
    detallesOSM[osm] = conTiempoLimite('https://api.openstreetmap.org/api/0.6/' + osm + '.json', {}, 8)
      .then(function (r) { if (!r.ok) throw new Error('OSM ' + r.status); return r.json(); })
      .then(function (d) { var e = d.elements && d.elements[0]; return e ? { tags: e.tags || {}, fecha: e.timestamp } : null; })
      .catch(function (e) { console.warn('Sin detalles de', osm, e); delete detallesOSM[osm]; return null; });
  }
  return detallesOSM[osm];
}
var COMBUSTIBLES = [
  [['fuel:diesel', 'fuel:biodiesel'], 'Gasoil'], [['fuel:HGV_diesel'], 'Gasoil para camiones'],
  [['fuel:GTL_diesel', 'fuel:diesel:premium', 'fuel:diesel:class2'], 'Gasoil premium'],
  [['fuel:octane_91', 'fuel:octane_92', 'fuel:octane_93', 'fuel:octane_95'], 'Nafta súper'],
  [['fuel:octane_97', 'fuel:octane_98', 'fuel:octane_100'], 'Nafta premium'],
  [['fuel:cng'], 'GNC'], [['fuel:lpg'], 'GLP (gas)'], [['fuel:adblue', 'adblue'], 'AdBlue / urea']
];
var PAGOS = { cash: 'efectivo', debit_cards: 'débito', credit_cards: 'crédito', mercadopago: 'Mercado Pago',
              fuel_cards: 'tarjetas de flota', contactless: 'sin contacto', cheque: 'cheque', visa: 'Visa',
              mastercard: 'Mastercard', maestro: 'Maestro', american_express: 'American Express', cards: 'tarjeta' };
function esSi(v) { return v === 'yes' || v === 'designated' || v === 'only'; }
function detallesDeTags(t, tipo, nombre) {
  var lineas = [];
  var marca = t.brand || '';
  if (marca && (!nombre || nombre.toLowerCase().indexOf(marca.toLowerCase()) === -1)) lineas.push(['Marca', marca]);
  if (t.operator && t.operator !== marca && t.operator !== nombre) lineas.push(['Lo atiende', t.operator]);
  var comb = [];
  COMBUSTIBLES.forEach(function (c) { if (c[0].some(function (k) { return esSi(t[k]); }) && comb.indexOf(c[1]) === -1) comb.push(c[1]); });
  if (comb.length) lineas.push(['Combustibles', comb.join(', ')]);
  var serv = [];
  function si(cond, texto) { if (cond && serv.indexOf(texto) === -1) serv.push(texto); }
  si(/^(convenience|kiosk|supermarket)$/.test(t.shop || '') || esSi(t.convenience), 'tienda / minimercado');
  si(esSi(t.food) || esSi(t.restaurant) || t.cuisine || /^(restaurant|fast_food|cafe)$/.test(t.amenity || ''), 'comida');
  si(esSi(t.cafe), 'café');
  si(esSi(t.toilets) || t.amenity === 'toilets' || t['toilets:access'] === 'customers', 'baños');
  si(esSi(t.shower) && tipo !== 'ducha', 'duchas');
  si(esSi(t.compressed_air), 'aire para las cubiertas');
  si(esSi(t.car_wash) || esSi(t['hgv:wash']), 'lavadero');
  si(t.internet_access === 'wlan' || esSi(t.internet_access), 'wifi');
  si(esSi(t.atm), 'cajero automático');
  si(esSi(t['service:vehicle:tyres']) || esSi(t['service:tyres']) || (t.shop === 'tyres' && tipo !== 'gomeria'), 'cubiertas');
  si(esSi(t['service:vehicle:truck']) && tipo !== 'taller', 'arreglo de camiones');
  si(esSi(t['service:vehicle:repair']) || esSi(t['service:vehicle:car_repair']), 'mecánica');
  si(esSi(t['service:vehicle:oil_change']) || esSi(t['service:vehicle:oil']), 'cambio de aceite');
  si(esSi(t['parking:hgv']) || esSi(t['hgv:parking']), 'estacionamiento para camiones');
  if (serv.length) lineas.push(['Tiene', serv.join(', ')]);
  if (t['capacity:hgv']) lineas.push(['Lugar para', t['capacity:hgv'] + ' camiones']);
  if (esSi(t.hgv)) lineas.push(['Camiones', 'según el mapa, entra un camión']);
  else if (t.hgv === 'no') lineas.push(['Camiones', 'según el mapa, NO entra un camión']);
  var pago = [];
  Object.keys(t).forEach(function (k) {
    var m = /^payment:(.+)$/.exec(k);
    if (m && esSi(t[k])) { var n = PAGOS[m[1]] || m[1].replace(/_/g, ' '); if (pago.indexOf(n) === -1) pago.push(n); }
  });
  if (pago.length) lineas.push(['Se paga con', pago.join(', ')]);
  if (t.description) lineas.push(['Dice', t.description]);
  return lineas;
}
function completarDetalles(osm, tipo) {
  bajarDetallesOSM(osm).then(function (d) {
    var caja = document.querySelector('.cartel-mas[data-osm="' + osm + '"]');
    if (!caja) return;   // el cartel ya se cerró
    if (!d) { caja.innerHTML = '<div class="cartel-fuente">Sin señal: no pude buscar más datos de este lugar.</div>'; return; }
    var t = d.tags, html = '';
    detallesDeTags(t, tipo, t.name || '').forEach(function (x) {
      html += '<div class="cartel-dato"><b>' + esc(x[0]) + ':</b> ' + esc(x[1]) + '</div>';
    });
    var web = t.website || t['contact:website'] || t.url;
    var wa = t['contact:whatsapp'] || t.whatsapp;
    if (web && /^https?:\/\//.test(web)) html += '<div class="cartel-dato"><a href="' + esc(web) + '" target="_blank" rel="noopener">Página web</a></div>';
    if (wa) html += '<div class="cartel-dato"><a href="https://wa.me/' + esc(String(wa).replace(/[^\d]/g, '')) +
                    '" target="_blank" rel="noopener">WhatsApp: ' + esc(wa) + '</a></div>';
    if (!html) html = '<div class="cartel-fuente">No hay más datos cargados de este lugar. Si lo conocés, contalo con "Reportar".</div>';
    if (d.fecha) {
      var f = new Date(d.fecha);
      if (!isNaN(f)) html += '<div class="cartel-fuente">Dato revisado en el mapa: ' +
        f.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }) + '</div>';
    }
    caja.innerHTML = html;
  });
}

// Lo que está alrededor: distancia a vos, kilómetro del viaje y otros lugares a menos de 300 m
var cartelCerca = [];
function armarCercania(l) {
  var ll = l.getLatLng(), html = '';
  function distancia(d) { return d < 1000 ? Math.max(10, Math.round(d / 10) * 10) + ' m' : numero(d / 1000, d < 10000 ? 1 : 0) + ' km'; }
  if (ubicacion.ultima) html += '<div class="cartel-dato">📍 A ' + distancia(ubicacion.ultima.distanceTo(ll)) + ' de vos (en línea recta)</div>';
  if (ruta.linea && ruta.linea.lugares) {
    var x = ruta.linea.lugares.filter(function (y) { return y.l === l; })[0];
    if (x) html += '<div class="cartel-dato">🛣️ En tu viaje: km ' + Math.round(x.km) + '</div>';
  }
  var cerca = [];
  LUGARES.forEach(function (t) {
    if (!gruposLugares[t.id]) return;
    gruposLugares[t.id].eachLayer(function (o) {
      if (o === l) return;
      var d = o.getLatLng().distanceTo(ll);
      if (d <= 300) cerca.push({ o: o, d: d, t: t });
    });
  });
  cerca.sort(function (a, b) { return a.d - b.d; });
  cartelCerca = cerca.slice(0, 5).map(function (c) { return c.o; });
  if (cerca.length) {
    html += '<div class="cartel-dato"><b>Al lado (a menos de 300 m):</b></div><div class="cartel-cerca">';
    cerca.slice(0, 5).forEach(function (c, i) {
      html += '<button type="button" data-cerca="' + i + '">' + c.t.icono + ' ' + esc(c.o.feature.properties.nombre || c.t.uno) +
              ' <small>' + distancia(c.d) + '</small></button>';
    });
    html += '</div>';
  }
  return html;
}
document.addEventListener('click', function (ev) {
  var b = ev.target.closest && ev.target.closest('[data-cerca]');
  if (!b) return;
  var o = cartelCerca[+b.getAttribute('data-cerca')];
  if (o) abrirCartelLugar(o);
});

function armarCartelLugar(f, l) {
  var p = f.properties;
  var tipo = LUGAR_POR_ID[p.tipo];
  var html = '<div class="cartel-tipo">' + tipo.icono + ' ' + esc(tipo.uno) + '</div>';
  html += '<div class="cartel-valor">' + esc(p.nombre || 'Sin nombre en el mapa') + '</div>';
  if (p.marca) html += '<div class="cartel-calle">' + esc(p.marca) + '</div>';
  if (p.direccion) html += '<div class="cartel-calle">' + esc(p.direccion) + '</div>';

  if (p.camiones === true) {
    html += '<div class="cartel-linea apto">✔ Figura como apto para camiones</div>';
  } else if (p.camiones === false) {
    html += '<div class="cartel-linea no-apto">✘ Figura como NO apto para camiones</div>';
  } else {
    html += '<div class="cartel-linea">No figura si entra un camión: preguntá antes de ir.</div>';
  }
  if (p.overture) html += '<div class="cartel-linea">⚠ Dato sin verificar: llamá antes de ir.</div>';   // v115
  if (p.extras && p.extras.length) html += '<div class="cartel-linea">Tiene: ' + esc(p.extras.join(', ')) + '</div>';
  html += htmlPrecio(precioDe(p));   // v112
  if (p.horario) html += '<div class="cartel-linea">Horario: ' + esc(horario(p.horario)) + '</div>';
  if (p.telefono) {
    var tel = String(p.telefono).split(/[;,]/)[0].trim();
    html += '<div class="cartel-linea">Teléfono: <a href="tel:' + esc(tel.replace(/[^\d+]/g, '')) + '">' + esc(tel) + '</a></div>';
  }

  if (!p.energia && !p.chofer && !p.overture) html += '<div class="cartel-mas" data-osm="' + esc(p.osm) + '"><div class="cartel-fuente">Buscando más datos...</div></div>';
  if (l) html += armarCercania(l);

  var c = f.geometry.coordinates;   // [longitud, latitud]
  html += '<a class="cartel-boton" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&amp;destination=' +
          c[1] + ',' + c[0] + '">Cómo llegar (Google Maps)</a>';
  // fotos, opiniones y horarios que la gente carga en Google (abre Google Maps buscando ese nombre en ese lugar)
  html += '<a class="cartel-boton fotos" target="_blank" rel="noopener" href="https://www.google.com/maps/search/' +
          encodeURIComponent(p.nombre || tipo.uno) + '/@' + c[1] + ',' + c[0] + ',17z">Ver fotos y opiniones (Google)</a>';
  html += '<div class="cartel-fuente">Google Maps no conoce las restricciones para camiones: mirá este mapa antes de salir.</div>';
  if (p.energia) html += '<div class="cartel-fuente">Fuente: lista oficial de estaciones de la Secretaría de Energía (no está en OpenStreetMap)</div>';
  else if (p.overture) html += '<div class="cartel-fuente">Fuente: <a href="https://overturemaps.org" target="_blank" rel="noopener">' +
          'Overture Maps</a> (datos de ' + esc(String(p.fuente_datos || 'Meta y Microsoft').replace(/\bmeta\b/, 'Meta')) + '; no está en OpenStreetMap)</div>';
  else if (p.chofer) html += '<div class="cartel-fuente">Lo agregó un chofer' + (p.fecha ? ' (' + esc(p.fecha) + ')' : '') + '</div>';
  else html += '<div class="cartel-fuente">Fuente: OpenStreetMap · <a href="https://www.openstreetmap.org/' + encodeURI(p.osm) +
          '" target="_blank" rel="noopener">ver en OpenStreetMap</a></div>';
  return html;
}

// "Mo-Fr 08:00-18:00; Sa 08:00-12:00" -> "Lun a Vie 08:00-18:00 · Sáb 08:00-12:00"
function horario(texto) {
  if (/^\s*24\/7\s*$/.test(texto)) return 'Abierto las 24 horas';
  var dias = { Mo: 'Lun', Tu: 'Mar', We: 'Mié', Th: 'Jue', Fr: 'Vie', Sa: 'Sáb', Su: 'Dom', PH: 'Feriados' };
  return String(texto)
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, function (d) { return dias[d]; })
    .replace(/([A-Za-zé]{3})-([A-Za-zé]{3})/g, '$1 a $2')
    .replace(/24\/7/g, 'las 24 horas')
    .replace(/\boff\b/g, 'cerrado')
    .replace(/\s*;\s*/g, ' · ');
}

function armarPanelLugares() {
  var lista = document.getElementById('lista-lugares');
  var titulo = document.getElementById('titulo-lugares');
  if (!lista || !titulo) return;   // index.html viejo guardado en el celular
  var total = LUGARES.reduce(function (s, l) { return s + (cantidadesLugares[l.id] || 0); }, 0);
  lista.innerHTML = '';
  titulo.hidden = lista.hidden = total === 0;
  if (!total) return;
  LUGARES.forEach(function (l) {
    var n = cantidadesLugares[l.id] || 0;
    var li = document.createElement('li');
    li.innerHTML =
      '<label' + (n ? '' : ' class="capa-vacia"') + '>' +
        '<input type="checkbox"' + (lugaresPrendidos[l.id] ? ' checked' : '') + (n ? '' : ' disabled') + '>' +
        '<span class="muestra-lugar">' + l.icono + '</span>' +
        '<span class="capa-texto">' + esc(l.nombre) +
          '<br><span class="capa-cantidad">' + (n ? n.toLocaleString('es-AR') + ' en el mapa' : 'Ninguno en esta zona') + '</span></span>' +
      '</label>';
    li.querySelector('input').addEventListener('change', function (ev) {
      if (ev.target.checked) lugaresPrendidos[l.id] = true; else delete lugaresPrendidos[l.id];
      guardar(CLAVE_LUGARES, lugaresPrendidos);
      mostrarLugares();
      cargarLugaresVista();
      if (ev.target.checked && mapa.getZoom() < ZOOM_LUGARES_LEJOS) {
        mostrarMensaje('Acercá el mapa para ver los lugares.');
        ocultarMensajeLuego(3000);
      }
    });
    lista.appendChild(li);
  });
}

// ===== 7c. Reportes de choferes =====
// Los choferes reportan con un formulario de Google (con la ubicación ya cargada).
// El administrador escribe "sí" en la columna Aprobado de la planilla, y una hoja "Aprobados"
// publicada como CSV se muestra acá. Configuración: datos/reportes_config.json
//   { "formulario": "https://docs.google.com/forms/d/e/.../viewform",
//     "campos": { "ubicacion": "entry.111", "lugar": "entry.222" },
//     "aprobados_csv": "https://docs.google.com/spreadsheets/d/e/.../pub?...&output=csv" }
// Si el archivo no está o le falta algo, no se muestra nada de reportes.
var reportesConfig = null;
var grupoReportes = null;

function cargarReportes() {
  fetch('datos/reportes_config.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('sin reportes_config.json'); return r.json(); })
    .then(function (c) {
      if (c && /^https:\/\/docs\.google\.com\/forms\//.test(c.formulario || '') && c.campos &&
          c.campos.ubicacion && c.campos.lugar) reportesConfig = c;
      if (!c || !/^https:\/\/docs\.google\.com\//.test(c.aprobados_csv || '')) return null;
      return fetch(c.aprobados_csv, { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('aprobados_csv ' + r.status);
        return r.text();
      });
    })
    .then(function (csv) {
      if (csv) { mostrarReportes(leerCSV(csv)); if (csv.length < 200000) guardar('mapa-camiones:reportes-csv', csv); }   // v125
      else dibujarReportes();
      mandarPendientes();
    })
    .catch(function (e) {
      console.warn('Reportes:', e.message);
      // v125: sin señal, la última lista de reportes aprobados que se bajó (antes no se veía ninguno)
      try {
        var guardados = leerGuardado('mapa-camiones:reportes-csv');
        if (guardados) mostrarReportes(leerCSV(guardados)); else dibujarReportes();
      } catch (e2) { /* nada */ }
    })
    .then(armarPanelReportes);
}

// Texto que identifica una restricción en el reporte (para saber de qué habla el chofer)
function describirRestriccion(p) {
  return textoValor(p) + (p.calle ? ' — ' + p.calle : '') + (p.osm ? ' (' + p.osm + ')' : '');
}

function linkFormulario(latlng, que) {
  if (!reportesConfig) return null;
  var c = reportesConfig.campos;
  return reportesConfig.formulario + '?usp=pp_url' +
    '&' + encodeURIComponent(c.ubicacion) + '=' + encodeURIComponent(latlng.lat.toFixed(5) + ', ' + latlng.lng.toFixed(5)) +
    '&' + encodeURIComponent(c.lugar) + '=' + encodeURIComponent(que || 'Nada marcado en el mapa');
}

function botonReportar(ll, que) {
  var url = ll && linkFormulario(L.latLng(ll), que);
  if (!url) return '';
  return '<a class="cartel-boton secundario" target="_blank" rel="noopener" href="' + esc(url) + '">' +
         '📣 Reportar un problema acá</a>';
}

// Dedo apretado (o clic derecho en la PC) en cualquier lugar: armar una ruta o reportar algo ahí
mapa.on('contextmenu', function (e) {
  var caja = L.DomUtil.create('div');
  caja.innerHTML = '<div class="cartel-valor">Este lugar</div>';
  if (panelRuta) {
    var fila = L.DomUtil.create('div', 'cartel-fila', caja);
    [['desde', 'Salir desde acá'], ['hasta', 'Ir hasta acá']].forEach(function (op) {
      var b = L.DomUtil.create('button', 'cartel-boton-chico', fila);
      b.type = 'button';
      b.textContent = '🧭 ' + op[1];
      L.DomEvent.on(b, 'click', function () {
        mapa.closePopup();
        ponerPunto(op[0], e.latlng);   // antes de abrir el panel: así no busca la ubicación si elegiste la salida
        abrirPanelRuta(true);
        elegirPunto(op[0], e.latlng);
      });
    });
  }
  var bFav = L.DomUtil.create('button', 'cartel-boton-chico', caja);   // v126
  bFav.type = 'button';
  bFav.textContent = '⭐ Guardar este lugar';
  L.DomEvent.on(bFav, 'click', function () { mapa.closePopup(); ofrecerGuardarFavorito(e.latlng, ''); });
  var url = linkFormulario(e.latlng, null);
  if (url) {
    var aviso = L.DomUtil.create('div', 'cartel-linea', caja);
    aviso.textContent = '¿Viste algo acá que no está en el mapa? Un puente bajo, una calle prohibida o cortada, una gomería...';
    var a = L.DomUtil.create('a', 'cartel-boton secundario', caja);
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = '📣 Reportar algo en este lugar';
  }
  if (!panelRuta && !url) return;
  abrirCartel(e.latlng, caja);
});

// CSV simple (respeta comillas, comas y saltos de línea dentro de un comentario)
function leerCSV(texto) {
  var filas = [], fila = [], campo = '', entreComillas = false;
  for (var i = 0; i < texto.length; i++) {
    var ch = texto[i];
    if (entreComillas) {
      if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') entreComillas = false;
      else campo += ch;
    } else if (ch === '"') entreComillas = true;
    else if (ch === ',') { fila.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas;
}

// Columnas de la hoja "Aprobados": fecha, qué pasa, ubicación, qué decía el mapa, medida, comentario
// v130: AVISOS DE CHOFERES CARGADOS A MANO (datos/avisos_choferes.json). El chofer manda avisos desde la navegación (pozos,
// arreglos, curvas, vías rotas...); los que no son radares ni lugares útiles los cargo ahí y se muestran como reportes
// (📣) para todos, sin tocar su planilla. Los que tienen `hasta` dejan de mostrarse pasada esa fecha.
var avisosChoferes = { filas: [], ultimas: [] };
bajarJSON('avisos_choferes.json').then(function (d) {
  var hoy = new Date().toISOString().slice(0, 10);
  avisosChoferes.filas = ((d && d.avisos) || []).filter(function (a) {
    return a && typeof a.lat === 'number' && typeof a.lon === 'number' && (!a.hasta || a.hasta >= hoy);
  }).map(function (a) { return [a.fecha || '', a.tipo || 'Aviso de un chofer', a.lat + ', ' + a.lon, 'Aviso de un chofer', a.medida || '', a.comentario || '']; });
  if (avisosChoferes.filas.length) mostrarReportes(avisosChoferes.ultimas);
});
function mostrarReportes(filas) {
  avisosChoferes.ultimas = filas = filas || [];
  filas = filas.concat(avisosChoferes.filas);   // v130
  var features = [];
  filas.forEach(function (f) {
    var m = /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(f[2] || '');
    if (!m) return;   // la fila de títulos o una ubicación que no se entiende
    var lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { fecha: fechaPlanilla(f[0]), tipo: f[1] || 'Reporte', lugar: f[3] || '',
                    medida: f[4] || '', comentario: f[5] || '' } });
  });
  grupoReportes = L.geoJSON({ type: 'FeatureCollection', features: features }, {
    pointToLayer: function (f, latlng) { return L.circleMarker(latlng); }
  });
  dibujarReportes();
}
// v97: los aprobados (de la planilla) + mis avisos rápidos (solo en este teléfono, hasta que vencen)
function dibujarReportes() {
  var feats = [];
  reportePorId = {};
  if (grupoReportes) grupoReportes.eachLayer(function (l) {
    var id = L.stamp(l);
    reportePorId[id] = l;
    feats.push({ type: 'Feature', geometry: l.feature.geometry, properties: { k: 'r', id: id } });
  });
  if (typeof misAvisosVigentes === 'function') misAvisosVigentes().forEach(function (a) {
    var t = AVISOS_RAPIDOS.filter(function (x) { return x.id === a.id; })[0], d = new Date(a.t);
    var l = L.circleMarker([a.lat, a.lng]);
    l.feature = { type: 'Feature', geometry: { type: 'Point', coordinates: [a.lng, a.lat] },
                  properties: { tipo: t.icono + ' ' + t.nombre, mio: true,
                                fecha: ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) } };
    var id = L.stamp(l);
    reportePorId[id] = l;
    feats.push({ type: 'Feature', geometry: l.feature.geometry, properties: { k: 'r', id: id } });
  });
  ponerDatos('reportes', feats);
}
var reportePorId = {};

// La planilla puede mandar la fecha como "18/11/2026 20:46:02" o como número de días
// desde el 30/12/1899 (así guarda Google las fechas): "46344.86531" -> "18/11/2026"
function fechaPlanilla(v) {
  v = String(v || '').trim();
  if (/^\d+([.,]\d+)?$/.test(v)) {
    var d = new Date(Date.UTC(1899, 11, 30) + Math.floor(parseFloat(v.replace(',', '.'))) * 86400000);
    if (isNaN(d)) return '';
    return ('0' + d.getUTCDate()).slice(-2) + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '/' + d.getUTCFullYear();
  }
  return v.split(' ')[0];
}

function armarCartelReporte(p) {
  var html = '<div class="cartel-tipo">📣 Reporte de un chofer</div>';
  html += '<div class="cartel-valor">' + esc(p.tipo) + '</div>';
  if (p.medida) html += '<div class="cartel-linea"><b>Medida informada:</b> ' + esc(p.medida) + '</div>';
  if (p.comentario) html += '<div class="cartel-linea">"' + esc(p.comentario) + '"</div>';
  if (p.lugar && p.lugar !== 'Nada marcado en el mapa') {
    html += '<div class="cartel-linea">En el mapa figuraba: ' + esc(p.lugar.replace(/\s*\((node|way)\/\d+\)$/, '')) + '</div>';
  }
  if (p.mio) return html + '<div class="veredicto sin_dato">Tu aviso de las ' + esc(p.fecha) +
    '<small>Lo ves solo vos hasta que se apruebe en la planilla de reportes.</small></div>';
  html += '<div class="veredicto sin_dato">Verificá en el lugar<small>Lo informó un chofer' +
          (p.fecha ? ' el ' + esc(p.fecha) : '') + ' y fue revisado, pero puede haber cambiado.</small></div>';
  return html;
}

function armarPanelReportes() {
  var lista = document.getElementById('lista-reportes');
  var titulo = document.getElementById('titulo-reportes');
  if (!lista || !titulo) return;   // index.html viejo guardado en el celular
  var n = 0;
  if (grupoReportes) grupoReportes.eachLayer(function () { n++; });
  var hay = reportesConfig || grupoReportes;
  titulo.hidden = lista.hidden = !hay;
  if (!hay) return;
  lista.innerHTML = '';
  var li = document.createElement('li');
  li.innerHTML =
    '<label' + (n ? '' : ' class="capa-vacia"') + '>' +
      '<input type="checkbox"' + (apagadas.reportes ? '' : ' checked') + (n ? '' : ' disabled') + '>' +
      '<span class="muestra-lugar">📣</span>' +
      '<span class="capa-texto">Reportes aprobados<br><span class="capa-cantidad">' +
        (n ? n.toLocaleString('es-AR') + ' en el mapa' : 'Todavía no hay') + '</span></span>' +
    '</label>';
  li.querySelector('input').addEventListener('change', function (ev) {
    if (ev.target.checked) delete apagadas.reportes; else apagadas.reportes = true;
    guardar(CLAVE_CAPAS, apagadas);
    ponerVisibilidad();
  });
  lista.appendChild(li);
  if (reportesConfig) {
    var ayuda = document.createElement('li');
    ayuda.className = 'reportes-ayuda';
    ayuda.textContent = 'Para reportar algo: tocá una marca del mapa y usá "Reportar un problema acá", ' +
                        'o dejá el dedo apretado sobre el lugar.';
    lista.appendChild(ayuda);
  }
}

// ===== 7d. Controles policiales fijos (toda Argentina) =====
// Los baja scripts/descargar_controles.py en datos/controles.geojson. Son pocos y casi todos están en las
// rutas, por eso no dependen de las zonas. Solo se ponen en el mapa los que caen en la vista (más fluido).
var CONTROLES = {
  policial:      { nombre: 'Control policial',        icono: '👮' },
  vial:          { nombre: 'Policía Caminera / Vial', icono: '🚓' },
  gendarmeria:   { nombre: 'Gendarmería',             icono: '🛂' },
  fitosanitario: { nombre: 'Control fitosanitario',   icono: '🌾' },
  // v90: pasos de frontera / aduanas (datos/fronteras.geojson, scripts/descargar_fronteras.py)
  frontera:      { nombre: 'Paso de frontera',        icono: '🛃' },
  // radares y cámaras (datos/radares.geojson, scripts/descargar_radares.py; pedido del chofer el 20/11/2026)
  radar:         { nombre: 'Radar de velocidad',      icono: '📷', radar: true },
  camara:        { nombre: 'Cámara de semáforo',      icono: '🚦', radar: true },
  // v111: lugares donde SUELEN poner radar móvil (reportados por choferes; scripts/correcciones_radares.json)
  radar_movil:   { nombre: 'Radar móvil',             icono: '📸', radar: true }
};
function esRadar(p) { return !!(CONTROLES[p.tipo] && CONTROLES[p.tipo].radar); }
// Los camiones tienen su propia máxima (80 km/h, lo marcó el chofer el 20/11/2026): aunque el cartel del radar diga
// 100 o 110, para el camión es 80. Solo para camiones de más de 3,5 t (o si no cargó el peso).
var MAXIMA_CAMION = 80;
function maximaCamion(m) {
  if (!m) return null;
  return (!camion || !camion.peso || camion.peso > 3.5) ? Math.min(m, MAXIMA_CAMION) : m;
}
var ZOOM_CONTROLES = 9;
var controles = { lista: [], actualizado: null, policiales: [], radares: [], radaresActualizado: null,
                  fronteras: [], fronterasActualizado: null };

function iconoControl(p) {
  if (p.tipo === 'radar' && p.maxima) return 'ic-r-' + maximaCamion(p.maxima);
  return 'ic-c-' + (CONTROLES[p.tipo] ? p.tipo : 'policial');
}
function ponerControles() {
  controles.lista = controles.policiales.concat(controles.radares, controles.fronteras);
  // todos juntos en una fuente de íconos (r = 1: radar o cámara, van en sus propias capas)
  ponerDatos('controles', controles.lista.map(function (it, i) {
    var p = it.f.properties;
    return { type: 'Feature', geometry: it.f.geometry, properties: { k: 'c', i: i, ic: iconoControl(p), r: esRadar(p) ? 1 : 0 } };
  }));
  if (zonasIndice.length) armarPanel();
}
function bajarControles(archivo, donde, fechaEn) {
  fetch(archivo, { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (d) {
      controles[fechaEn] = d.actualizado;
      controles[donde] = (d.features || []).map(function (f) {
        var c = f.geometry.coordinates;
        return { f: f, latlng: L.latLng(c[1], c[0]) };
      });
      ponerControles();
    })
    .catch(function (e) { console.warn('Sin ' + archivo + ':', e); });
}
bajarControles('datos/controles.geojson', 'policiales', 'actualizado');
bajarControles('datos/radares.geojson', 'radares', 'radaresActualizado');
bajarControles('datos/fronteras.geojson', 'fronteras', 'fronterasActualizado');
bajarFeriados();

function abrirCartelControl(it) {
  var p = it.f.properties, tipo = CONTROLES[p.tipo] || CONTROLES.policial;
  abrirCartel(it.latlng, armarCartelControl(p) + botonReportar(it.latlng, tipo.nombre + (p.nombre ? ' ' + p.nombre : '') + ' (' + p.osm + ')'));
}
function mostrarControles() { /* (antes ponía y sacaba marcas según la vista; ahora lo hace MapLibre) */ }

function armarCartelRadar(p) {
  var tipo = CONTROLES[p.tipo];
  var html = '<div class="cartel-tipo">' + tipo.icono + ' ' + esc(tipo.nombre) + '</div>';
  var mc = maximaCamion(p.maxima);
  if (p.tipo === 'radar_movil') {   // v111
    html += '<div class="cartel-valor">Suelen poner radar móvil acá</div>';
    html += '<div class="cartel-linea">Respetá la máxima: ' + MAXIMA_CAMION + ' km/h para camiones en ruta (o menos si el cartel lo dice).</div>';
  } else if (p.tipo === 'radar') {
    html += '<div class="cartel-valor">' + (mc ? 'Máxima ' + mc + ' km/h para tu camión' : 'Radar (no figura la máxima)') + '</div>';
    if (mc && mc < p.maxima) html += '<div class="cartel-linea">El cartel dice ' + p.maxima + ' km/h (para autos); ' +
                                     'los camiones, ' + MAXIMA_CAMION + '.</div>';
  } else {
    html += '<div class="cartel-valor">Fotomulta por cruzar en rojo</div>';
    if (mc) html += '<div class="cartel-linea">También controla velocidad: máxima ' + mc + ' km/h para tu camión</div>';
  }
  if (p.nombre) html += '<div class="cartel-calle">' + esc(p.nombre) + '</div>';
  if (p.ruta) html += '<div class="cartel-calle">' + esc(p.ruta) + '</div>';
  if (p.operador) html += '<div class="cartel-calle">' + esc(p.operador) + '</div>';
  if (p.corregido) html += '<div class="cartel-linea">✔ ' + (/^chofer\//.test(p.osm || '') ? 'Lo reportó un chofer' : 'Lugar corregido por un chofer') + '</div>';   // v105
  if (/^chofer\//.test(p.osm || '')) {   // v111: agregado por un chofer (no está en OpenStreetMap)
    html += '<div class="cartel-fuente">Fuente: reporte de un chofer' + (p.corregido ? ' · ' + esc(p.corregido) : '') + '</div>';
    return html;
  }
  html += '<div class="cartel-fuente">Figura en OpenStreetMap: puede no estar funcionando, haberse movido, o haber ' +
          'radares que no figuran.</div>';
  html += '<div class="cartel-fuente">Fuente: OpenStreetMap' + (controles.radaresActualizado ? ' (' + fecha(controles.radaresActualizado) + ')' : '') +
          ' · <a href="https://www.openstreetmap.org/' + encodeURI(p.osm) + '" target="_blank" rel="noopener">ver en OpenStreetMap</a></div>';
  return html;
}
function armarCartelControl(p) {
  if (esRadar(p)) return armarCartelRadar(p);
  var tipo = CONTROLES[p.tipo] || CONTROLES.policial;
  var html = '<div class="cartel-tipo">' + tipo.icono + ' ' + esc(tipo.nombre) + '</div>';
  html += '<div class="cartel-valor">' + esc(p.nombre || tipo.nombre) + '</div>';
  if (p.operador) html += '<div class="cartel-calle">' + esc(p.operador) + '</div>';
  if (p.ruta) html += '<div class="cartel-calle">' + esc(p.ruta) + '</div>';
  if (p.tipo === 'fitosanitario') {
    html += '<div class="cartel-linea">Revisan la carga (frutas, verduras, animales). Tené a mano la documentación.</div>';
  } else if (p.tipo === 'frontera') {
    if (p.por_agua) html += '<div class="cartel-linea"><b>Cruce por río</b> (lancha o balsa): con el camión, solo si hay balsa para vehículos.</div>';
    html += '<div class="cartel-linea">Paso internacional: llevá pasaporte o DNI y los papeles del camión y de la carga (MIC/DTA).</div>';
    html += '<div class="cartel-linea">Los pasos de montaña cierran seguido por nieve o viento: ' +
            '<a href="https://www.argentina.gob.ar/seguridad/pasosinternacionales" target="_blank" rel="noopener">ver si está abierto</a>.</div>';
  } else {
    html += '<div class="cartel-linea">Tené a mano los papeles del camión y de la carga.</div>';
  }
  if (p.horario) html += '<div class="cartel-linea">Horario: ' + esc(horario(p.horario)) + '</div>';
  if (p.telefono) {
    var tel = String(p.telefono).split(/[;,]/)[0].trim();
    html += '<div class="cartel-linea">Teléfono: <a href="tel:' + esc(tel.replace(/[^\d+]/g, '')) + '">' + esc(tel) + '</a></div>';
  }
  html += p.tipo === 'frontera'
    ? '<div class="cartel-fuente">Figura en OpenStreetMap: confirmá el horario y si está abierto antes de viajar.</div>'
    : '<div class="cartel-fuente">Figura en OpenStreetMap como control fijo: puede no estar funcionando siempre, ' +
      'y puede haber controles que no figuran.</div>';
  var act = p.tipo === 'frontera' ? controles.fronterasActualizado : controles.actualizado;
  html += '<div class="cartel-fuente">Fuente: OpenStreetMap' + (act ? ' (' + fecha(act) + ')' : '') +
          ' · <a href="https://www.openstreetmap.org/' + encodeURI(p.osm) + '" target="_blank" rel="noopener">ver en OpenStreetMap</a></div>';
  return html;
}

// Controles cerca de una ruta (para la lista del resultado y para la voz al manejar)
function controlesEnRuta(puntosRuta) {
  if (!controles.lista.length || !puntosRuta.length) return [];
  var lat0 = puntosRuta[0][0] * Math.PI / 180, kx = Math.cos(lat0) * 111320, ky = 110540;
  // v124: casilleros de ~3 km por donde pasa la ruta (con sus vecinos): solo los controles de esos casilleros se miden
  // contra la ruta. Antes se medían todos los del rectángulo (en un viaje largo, casi todos los del país: 1–2 s).
  var cerca = {}, G = 0.03;
  for (var q = 0; q < puntosRuta.length; q++) {
    var pa = puntosRuta[q], pb = puntosRuta[q + 1] || pa;
    var pasosG = Math.max(1, Math.ceil(Math.max(Math.abs(pb[0] - pa[0]), Math.abs(pb[1] - pa[1])) / (G * 0.6)));
    for (var w = 0; w < pasosG; w++) {
      var gy = Math.floor((pa[0] + (pb[0] - pa[0]) * w / pasosG) / G), gx = Math.floor((pa[1] + (pb[1] - pa[1]) * w / pasosG) / G);
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) cerca[(gy + dy) + ',' + (gx + dx)] = 1;
    }
  }
  var res = [];
  controles.lista.forEach(function (it) {
    if (!cerca[Math.floor(it.latlng.lat / G) + ',' + Math.floor(it.latlng.lng / G)]) return;
    var px = it.latlng.lng * kx, py = it.latlng.lat * ky, mejor = Infinity, idx = 0, tMejor = 0;
    for (var i = 1; i < puntosRuta.length; i++) {
      var ax = puntosRuta[i - 1][1] * kx, ay = puntosRuta[i - 1][0] * ky, bx = puntosRuta[i][1] * kx, by = puntosRuta[i][0] * ky;
      var vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      var t = L2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2)) : 0;
      var d = Math.hypot(ax + t * vx - px, ay + t * vy - py);
      if (d < mejor) { mejor = d; idx = i - 1; tMejor = t; }
    }
    var maxD = esRadar(it.f.properties) ? 35 : it.f.properties.tipo === 'frontera' ? 200 : 60;   // el complejo de frontera queda al costado
    if (mejor <= maxD) res.push({ item: it, orden: idx, t: tMejor });
  });
  return res.sort(function (a, b) { return a.orden - b.orden; });
}

// ===== 7e. Cortes de calle y obras EN VIVO (TomTom) =====
// TomTom junta cortes, obras y accidentes de muchas fuentes (municipios, policía, autos con GPS).
// Se piden en "cuadraditos" (tiles vectoriales de nivel 13, unos 5 x 4 km): el plan gratis da 200.000 por mes
// (los pedidos de detalle, en cambio, son solo 2.500 por mes: se usan únicamente al tocar un corte, para saber
// entre qué calles es). Se piden los de lo que se ve (con el mapa cerca) y los de por donde pasa una ruta, y
// quedan solo en la memoria de la página por 10 minutos. Clave: datos/ruta_config.json ("tomtom_clave").
var CORTES = { z: 13, vigencia: 10 * 60 * 1000, zoom: 13, maxCeldasVista: 8, maxCeldasRuta: 40 };
var TIPO_CORTE = { 1: 'Accidente', 3: 'Peligro en la calle', 7: 'Carril cerrado', 8: 'Calle cortada',
                   9: 'Obra en la calle', 11: 'Calle inundada', 14: 'Vehículo detenido' };
var cortes = { celdas: {}, atribucion: false };

function claveTomTom() { return ruta && ruta.config && ruta.config.tomtom_clave; }   // ruta se define más abajo

function bajarCeldaCortes(clave) {
  var clv = claveTomTom();
  if (!clv) return Promise.resolve();
  var c = cortes.celdas[clave];
  if (c && c.pedido) return c.pedido;
  if (c && Date.now() - c.hora < CORTES.vigencia) return Promise.resolve();
  var celda = cortes.celdas[clave] = { hora: c ? c.hora : 0, capas: c ? c.capas : [], pedido: null };
  var xy = clave.split(',');
  var url = 'https://api.tomtom.com/traffic/map/4/tile/incidents/' + CORTES.z + '/' + xy[0] + '/' + xy[1] + '.pbf?key=' +
    encodeURIComponent(clv) + '&language=es-ES&tags=' +
    encodeURIComponent('[icon_category,description,end_date,id,probability_of_occurrence,road_category,traffic_road_coverage]');
  celda.pedido = conTiempoLimite(url, {}, 15)
    .then(function (r) { if (!r.ok) throw new Error('TomTom ' + r.status); return r.arrayBuffer(); })
    .then(function (b) { ponerCortes(clave, leerTileCortes(new Uint8Array(b), +xy[0], +xy[1])); celda.hora = Date.now(); })
    .catch(function (e) {
      console.warn('Sin cortes en vivo:', e.message);
      celda.hora = Date.now() - CORTES.vigencia + 2 * 60 * 1000;   // reintenta en dos minutos
    })
    .then(function () { celda.pedido = null; });
  return celda.pedido;
}

// --- Lector de "vector tiles" (formato Mapbox, protobuf). Es chico y así no hay que agregar una biblioteca. ---
function leerTileCortes(b, tx, ty) {
  function varint(s) {
    var r = 0, m = 1, c;
    do { c = b[s.i++]; r += (c & 0x7f) * m; m *= 128; } while (c >= 128);
    return r;
  }
  function campos(ini, fin, cada) {   // recorre los campos de un mensaje: cada(número, tipo, s)
    var s = { i: ini };
    while (s.i < fin) {
      var k = varint(s), n = Math.floor(k / 8), t = k & 7, antes;
      if (t === 0) { antes = s.i; cada(n, t, s); if (s.i === antes) varint(s); }
      else if (t === 2) { var largo = varint(s); var fin2 = s.i + largo; cada(n, t, s, fin2); s.i = fin2; }
      else if (t === 1) s.i += 8;
      else if (t === 5) s.i += 4;
      else break;
    }
  }
  function texto(ini, fin) { return new TextDecoder().decode(b.subarray(ini, fin)); }
  var n2 = Math.pow(2, CORTES.z), res = [];
  campos(0, b.length, function (n, t, s, fin) {
    if (n !== 3 || t !== 2) return;   // capa
    var nombre = '', claves = [], valores = [], feats = [], extent = 4096;
    campos(s.i, fin, function (m, tt, s2, fin2) {
      if (m === 1 && tt === 2) nombre = texto(s2.i, fin2);
      else if (m === 3 && tt === 2) claves.push(texto(s2.i, fin2));
      else if (m === 4 && tt === 2) {
        var v = null;
        campos(s2.i, fin2, function (q, t3, s3, fin3) {
          if (q === 1 && t3 === 2) v = texto(s3.i, fin3);
          else if (t3 === 0) { v = varint(s3); if (q === 6) v = (v % 2) ? -(v + 1) / 2 : v / 2; }   // int / sint
          // los números con coma (rumbo) se saltean: no hacen falta
        });
        valores.push(v);
      }
      else if (m === 5 && tt === 0) extent = varint(s2);
      else if (m === 2 && tt === 2) feats.push([s2.i, fin2]);
    });
    var esLinea = /flow/i.test(nombre);
    feats.forEach(function (rango) {
      var tags = [], geom = [], tipo = 0;
      campos(rango[0], rango[1], function (m, tt, s2, fin2) {
        var arr = (m === 2) ? tags : (m === 4) ? geom : null;
        if (tt === 0 && m === 3) { tipo = varint(s2); return; }
        if (!arr || tt !== 2) return;
        var s4 = { i: s2.i };
        while (s4.i < fin2) arr.push(varint(s4));
      });
      var p = {};
      for (var k = 0; k + 1 < tags.length; k += 2) p[claves[tags[k]]] = valores[tags[k + 1]];
      // geometría: comandos MoveTo / LineTo con coordenadas relativas (zigzag) dentro del cuadradito
      var lineas = [], actual = null, x = 0, y = 0, i = 0;
      while (i < geom.length) {
        var cmd = geom[i] & 7, cuenta = geom[i] >> 3; i++;
        if (cmd === 7) continue;
        for (var j = 0; j < cuenta; j++) {
          var dx = geom[i++], dy = geom[i++];
          x += (dx % 2) ? -(dx + 1) / 2 : dx / 2;
          y += (dy % 2) ? -(dy + 1) / 2 : dy / 2;
          var lng = (tx + x / extent) / n2 * 360 - 180;
          var lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + y / extent) / n2))) * 180 / Math.PI;
          if (cmd === 1) { actual = [[lng, lat]]; lineas.push(actual); } else actual.push([lng, lat]);
        }
      }
      if (!lineas.length) return;
      res.push({ linea: esLinea, puntoSolo: !esLinea && p.poi_type === 'standalone_poi', tags: p, lineas: lineas });
    });
  });
  // de los puntos, solo los "sueltos" (los de punta de una línea ya están en la línea)
  return res.filter(function (f) { return f.linea || f.puntoSolo; });
}

// Convierte un corte del cuadradito en una restricción más (capa 'corte') con el mismo formato que las de OSM
function featureCorte(f) {
  var q = f.tags, cats = [], eventos = [];
  Object.keys(q).forEach(function (k) {
    if (/^icon_category(_\d+)?$/.test(k)) cats.push(+q[k]);
    if (/^description(_\d+)?$/.test(k) && q[k]) eventos.push(q[k]);
  });
  var cat = cats.filter(function (c) { return TIPO_CORTE[c]; })[0];
  if (cat == null) return null;   // embotellamientos, niebla, grupos: no interesan acá
  var probable = !q.probability_of_occurrence || /certain|probable/.test(q.probability_of_occurrence);
  var cortada = probable && (cats.indexOf(8) !== -1 || eventos.some(function (t) { return /^cerrad|cortad/i.test(t); }));
  var geometria = f.linea
    ? (f.lineas.length === 1 ? { type: 'LineString', coordinates: f.lineas[0] } : { type: 'MultiLineString', coordinates: f.lineas })
    : { type: 'Point', coordinates: f.lineas[0][0] };
  return {
    type: 'Feature', geometry: geometria,
    properties: { capa: 'corte', titulo: cortada ? 'Calle cortada' : TIPO_CORTE[cat], cortada: cortada, calle: null,
                  eventos: eventos.join('. '), hasta: q.end_date || null, una_mano: q.traffic_road_coverage === 'one_side',
                  detalle: detalleCorte(eventos.join('. '), q.end_date, q.traffic_road_coverage === 'one_side'),
                  fuente: 'TomTom (en vivo)', id_tomtom: q.id || null }
  };
}
function detalleCorte(eventos, hasta, unaMano) {
  return (eventos ? eventos + '. ' : '') + (hasta ? 'Hasta: ' + fechaHora(hasta) + '. ' : '') +
    (unaMano ? 'Es en una sola mano. ' : '') + 'Dato en vivo de TomTom: puede haberse levantado o no figurar todavía.';
}

function ponerCortes(clave, lista) {
  var celda = cortes.celdas[clave];
  celda.capas.forEach(function (l) { grupos.corte.removeLayer(l); });
  celda.capas = [];
  lista.forEach(function (f) {
    var feat = featureCorte(f);
    if (!feat) return;
    grupos.corte.addData(feat);
    var capas = grupos.corte.getLayers();
    celda.capas.push(capas[capas.length - 1]);
  });
  cantidades.corte = grupos.corte.getLayers().length;
  if (!cortes.atribucion && cantidades.corte) {
    var pie = document.getElementById('pie-tomtom');   // el crédito va en el pie, junto al de OpenStreetMap
    if (pie) pie.hidden = false;
    cortes.atribucion = true;
  }
  // si llegan varios cuadraditos juntos, se redibuja una sola vez
  clearTimeout(cortes.timer);
  cortes.timer = setTimeout(function () { if (zonasIndice.length && !panel.hidden) armarPanel(); }, 250);
}

// Al tocar un corte: entre qué calles es (un pedido de detalle por corte tocado, y queda guardado)
var detallesCorte = {};
function detalleCorteAlAbrir(p, actualizar) {
  if (!p || !p.id_tomtom || p.calle || !claveTomTom()) return;
  var poner = function (d) {
    if (!d) return;
    p.calle = d.calle;
    if (d.hasta && !p.hasta) p.hasta = d.hasta;
    p.detalle = detalleCorte(p.eventos, p.hasta, p.una_mano);
    actualizar();
  };
  if (detallesCorte[p.id_tomtom]) { detallesCorte[p.id_tomtom].then(poner); return; }
  var url = 'https://api.tomtom.com/traffic/services/5/incidentDetails?key=' + encodeURIComponent(claveTomTom()) +
    '&ids=' + encodeURIComponent(p.id_tomtom) + '&language=es-ES&fields=' +
    encodeURIComponent('{incidents{properties{id,from,to,roadNumbers,endTime}}}');
  detallesCorte[p.id_tomtom] = conTiempoLimite(url, {}, 10)
    .then(function (r) { if (!r.ok) throw new Error('TomTom ' + r.status); return r.json(); })
    .then(function (d) {
      var q = d.incidents && d.incidents[0] && d.incidents[0].properties;
      if (!q) return null;
      var calle = (q.roadNumbers && q.roadNumbers.length ? q.roadNumbers.join(' / ') + ' — ' : '') +
                  (q.from && q.to && q.from !== q.to ? 'Entre ' + sinCalle(q.from) + ' y ' + sinCalle(q.to) : sinCalle(q.from || q.to));
      return { calle: calle || null, hasta: q.endTime || null };
    })
    .catch(function (err) { console.warn('Sin detalle del corte:', err.message); delete detallesCorte[p.id_tomtom]; return null; });
  detallesCorte[p.id_tomtom].then(poner);
}

function sinCalle(s) {
  return String(s || '').replace(/^(Calle|Avenida) /, '').replace(/ \/ (Calle|Avenida) /g, ' / ').replace(/ exit \[[^\]]*\]/g, '');
}

// Número de cuadradito (nivel 13) de un punto
function celdaDe(lat, lng) {
  var n = Math.pow(2, CORTES.z);
  var x = Math.floor((lng + 180) / 360 * n);
  var y = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  return x + ',' + y;
}
function celdasEn(limites) {
  var a = celdaDe(limites.getNorth(), limites.getWest()).split(','), b = celdaDe(limites.getSouth(), limites.getEast()).split(',');
  var res = [];
  for (var x = +a[0]; x <= +b[0]; x++) for (var y = +a[1]; y <= +b[1]; y++) res.push(x + ',' + y);
  return res;
}

// Los de lo que se ve (solo de cerca: de lejos serían muchos cuadraditos)
function mostrarCortes() {
  if (!claveTomTom() || apagadas.corte || mapa.getZoom() < CORTES.zoom) return;
  var centro = mapa.getCenter();
  // los más cercanos al centro primero (si la pantalla es grande y son muchos, los de la orilla quedan)
  celdasEn(mapa.getBounds()).map(function (k) {
    var xy = k.split(','), n = Math.pow(2, CORTES.z);
    var lng = (+xy[0] + 0.5) / n * 360 - 180;
    var lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (+xy[1] + 0.5) / n))) * 180 / Math.PI;
    return { k: k, d: centro.distanceTo([lat, lng]) };
  }).sort(function (a, b) { return a.d - b.d; }).slice(0, CORTES.maxCeldasVista)
    .forEach(function (c) { bajarCeldaCortes(c.k); });
}
mapa.on('moveend', conFreno(mostrarCortes, 3000));
// Con el mapa abierto (por ejemplo, navegando) se actualizan cada 10 minutos
setInterval(function () { if (!document.hidden) mostrarCortes(); }, 60 * 1000);

// Los de los cuadraditos por donde pasan uno o varios recorridos (para revisar la ruta). Nunca falla.
function cargarCortesEn(listas) {
  if (!claveTomTom()) return Promise.resolve();
  var vistas = {}, orden = [];
  function marcar(lat, lng) { var k = celdaDe(lat, lng); if (!vistas[k]) { vistas[k] = true; orden.push(k); } }
  listas.forEach(function (puntos) {
    for (var i = 0; i < puntos.length; i++) {
      marcar(puntos[i][0], puntos[i][1]);
      // en una ruta recta los puntos pueden estar a varios km: se agregan puntos intermedios cada ~1 km
      if (i + 1 < puntos.length) {
        var d = L.latLng(puntos[i]).distanceTo(puntos[i + 1]), pasos = Math.floor(d / 1000);
        for (var j = 1; j <= pasos; j++) {
          var t = j / (pasos + 1);
          marcar(puntos[i][0] + (puntos[i + 1][0] - puntos[i][0]) * t, puntos[i][1] + (puntos[i + 1][1] - puntos[i][1]) * t);
        }
      }
    }
  });
  // en un viaje muy largo: los de la salida y la llegada (ahí están las calles chicas)
  if (orden.length > CORTES.maxCeldasRuta) {
    var mitad = CORTES.maxCeldasRuta / 2;
    orden = orden.slice(0, mitad).concat(orden.slice(-mitad));
  }
  return Promise.all(orden.map(bajarCeldaCortes));
}

function fechaHora(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ===== 8. Panel para prender y apagar capas =====
// Opciones del panel "Qué mostrar": pocas y juntas (antes había una casilla por cada tipo de dato)
var OPCIONES_MAPA = [
  { id: 'restricciones', icono: '⛔', nombre: 'Donde no pasás', detalle: 'Puentes bajos, pesos, prohibidos, calles angostas',
    capas: ['altura', 'peso', 'largo', 'prohibido', 'ancho', 'barrera'] },
  { id: 'verificar', icono: '⚠️', nombre: 'Para verificar', detalle: 'Pasos bajos sin altura, calles en obra',
    capas: ['verificar', 'verificar_autopista', 'obra'] },
  { id: 'corte', icono: '🚧', nombre: 'Cortes en vivo', detalle: 'Calles cortadas ahora (TomTom)', capas: ['corte'],
    hay: function () { return !!claveTomTom(); } },
  { id: 'sin_salida', icono: '🔚', nombre: 'Calles sin salida', detalle: 'Se ven de cerca', capas: ['sin_salida'] },
  { id: 'lugares', icono: '⛽', nombre: 'Lugares útiles', detalle: 'Gomerías, combustible, paradores, duchas', lugares: true },
  { id: 'controles', icono: '👮', nombre: 'Controles y radares', detalle: 'Policía, Gendarmería, radares, cámaras y pasos de frontera', clave: 'controles',
    hay: function () { return controles.lista.length > 0; } },
  { id: 'trenes', icono: '🚂', nombre: 'Pasos a nivel', detalle: 'Donde la calle o la ruta cruza las vías del tren', clave: 'trenes',
    hay: function () { return pasosTren.lista.length > 0; } },
  { id: 'red_pesada', icono: '🟩', nombre: 'Calles para camiones', detalle: 'Red de tránsito pesado', clave: 'red_pesada',
    hay: function () { return !!redPesada.grupo; } },
  { id: 'reportes', icono: '📣', nombre: 'Reportes de choferes', clave: 'reportes',
    hay: function () { return !!(reportesConfig || grupoReportes); } },
  { id: 'ver_gris', icono: '⚪', nombre: 'También donde sí pasás', detalle: 'En gris', alReves: true }
];
function opcionPrendida(o) {
  if (o.lugares) return LUGARES.some(function (l) { return lugaresPrendidos[l.id]; });
  if (o.alReves) return !!apagadas[o.id];   // ver_gris: se guarda "prendido" (arranca apagado)
  if (o.clave) return !apagadas[o.clave];
  return o.capas.some(function (id) { return !apagadas[id]; });
}
function cambiarOpcion(o, prender) {
  if (o.lugares) {
    LUGARES.forEach(function (l) { if (prender) lugaresPrendidos[l.id] = true; else delete lugaresPrendidos[l.id]; });
    guardar(CLAVE_LUGARES, lugaresPrendidos);
    mostrarLugares();
    cargarLugaresVista();
    if (prender && mapa.getZoom() < ZOOM_LUGARES_LEJOS) { mostrarMensaje('Acercá el mapa para ver los lugares.'); ocultarMensajeLuego(3000); }
    return;
  }
  if (o.alReves) {
    if (prender) apagadas[o.id] = true; else delete apagadas[o.id];
    guardar(CLAVE_CAPAS, apagadas);
    repintar();
    return;
  }
  if (o.clave) {
    if (prender) delete apagadas[o.clave]; else apagadas[o.clave] = true;
    guardar(CLAVE_CAPAS, apagadas);
    ponerVisibilidad();
    return;
  }
  o.capas.forEach(function (id) { if (prender) delete apagadas[id]; else apagadas[id] = true; });
  guardar(CLAVE_CAPAS, apagadas);
  if (o.id === 'sin_salida' && prender && mapa.getZoom() < ZOOM_SIN_SALIDA) {
    mostrarMensaje('Acercá el mapa para ver las calles sin salida.'); ocultarMensajeLuego(3000);
  }
  if (o.id === 'corte' && prender) mostrarCortes();
  repintar();
}

function armarPanel() {
  var lista = document.getElementById('lista-capas');
  lista.innerHTML = '';
  OPCIONES_MAPA.forEach(function (o) {
    if (o.hay && !o.hay()) return;
    var li = document.createElement('li');
    li.innerHTML =
      '<label><input type="checkbox"' + (opcionPrendida(o) ? ' checked' : '') + '>' +
        '<span class="muestra-capa" aria-hidden="true">' + o.icono + '</span>' +
        '<span class="capa-texto">' + esc(o.nombre) +
          (o.detalle ? '<br><span class="capa-cantidad">' + esc(o.detalle) + '</span>' : '') + '</span>' +
      '</label>';
    li.querySelector('input').addEventListener('change', function (ev) { cambiarOpcion(o, ev.target.checked); });
    lista.appendChild(li);
  });
  // abajo, chiquito: de dónde salen los datos y el aviso de la zona que estás mirando
  var nota = document.getElementById('nota-datos');
  var c = mapa.getCenter();
  var aca = zonasIndice.filter(function (z) { return z.aviso && z.limites && L.latLngBounds(z.limites).contains(c); })[0];
  nota.textContent = 'Datos: OpenStreetMap' + (claveTomTom() ? ', TomTom' : '') + ' y ordenanzas. Pueden estar incompletos. ' +
                    'Versión ' + VERSION_APP + '.';
  if (aca) {
    var av = document.createElement('span');
    av.className = 'nota-aviso';
    av.textContent = '⚠ ' + aca.aviso;
    nota.appendChild(av);
  }
  armarBotonesZonas();
}

// "Ir a una ciudad": lista desplegable para saltar a cada zona (solo si hay más de una)
function armarBotonesZonas() {
  var caja = document.getElementById('ir-zonas');
  if (!caja) return;   // index.html viejo guardado en el celular
  if (zonasIndice.length < 2) { caja.hidden = true; return; }
  // con muchas ciudades, una lista desplegable (en el celular abre la lista grande del teléfono)
  var ordenadas = zonasIndice.filter(function (z) { return z.archivo; }).sort(function (a, b) { return a.titulo.localeCompare(b.titulo, 'es'); });
  var claveLista = ordenadas.map(function (z) { return z.id; }).join(',');
  if (caja.dataset.lista === claveLista) return;   // ya está armada (armarPanel se llama seguido)
  caja.dataset.lista = claveLista;
  caja.innerHTML = '<label class="ir-zonas-titulo" for="selector-zona">Ir a una ciudad con datos:</label>';
  var sel = document.createElement('select');
  sel.id = 'selector-zona';
  sel.className = 'selector-zona';
  sel.innerHTML = '<option value="">Elegí una ciudad (' + ordenadas.length + ')</option>' +
    ordenadas.map(function (z) { return '<option value="' + esc(z.id) + '">' + esc(z.titulo) + '</option>'; }).join('');
  sel.addEventListener('change', function () {
    var z = zonasIndice.filter(function (x) { return x.id === sel.value; })[0];
    sel.value = '';
    if (!z) return;
    abrirPanel(false);
    var ir = z.ir_a;
    if (ir && ir.centro) mapa.setView(ir.centro, ir.zoom || 13);
    else mapa.fitBounds(z.limites);
  });
  caja.appendChild(sel);
  caja.hidden = false;
}

// Recordar dónde quedó mirando el mapa
mapa.on('moveend', conFreno(function () {
  var c = mapa.getCenter();
  guardar(CLAVE_VISTA, { lat: +c.lat.toFixed(5), lng: +c.lng.toFixed(5), zoom: mapa.getZoom() });
  revisarAvisoZona();
}, 5000));

// Aviso especial de una zona (ej.: Mar del Plata casi no tiene restricciones cargadas).
// Se muestra una vez cada vez que se abre la página, al mirar esa zona.
var avisosMostrados = {};
function revisarAvisoZona() {
  // con el panel de ruta arriba (escribiendo) el aviso lo taparía: se muestra después
  if (panelRuta && !panelRuta.hidden && !panelRuta.classList.contains('con-resultado')) return;
  if (typeof nav !== 'undefined' && nav && nav.activo) return;   // v124: manejando no (tapaba el mapa al entrar a cada ciudad)
  var c = mapa.getCenter();
  var m = document.getElementById('mensaje');
  zonasIndice.forEach(function (zi) {
    var z = { zona: zi };
    var lim = z.zona.limites;
    if (!z.zona.aviso || !lim) return;
    var adentro = !(c.lat < lim[0][0] || c.lat > lim[1][0] || c.lng < lim[0][1] || c.lng > lim[1][1]);
    // si me fui de la zona, el aviso de esa zona ya no corresponde
    if (!adentro && !m.hidden && m.textContent.indexOf(z.zona.aviso) !== -1) ocultarMensaje();
    if (!adentro || avisosMostrados[z.zona.id]) return;
    avisosMostrados[z.zona.id] = true;
    mostrarMensaje('⚠ ' + z.zona.aviso);
    setTimeout(function () {
      var m = document.getElementById('mensaje');
      if (m.textContent.indexOf(z.zona.aviso) !== -1) ocultarMensaje();
    }, 15000);
  });
}
document.getElementById('mensaje').addEventListener('click', ocultarMensaje);

var botonCapas = document.getElementById('btn-capas');
var panel = document.getElementById('panel-capas');
function abrirPanel(abrir) {
  if (abrir && typeof abrirPanelRuta === 'function') abrirPanelRuta(false);
  panel.hidden = !abrir;
  if (abrir) armarPanel();
  botonCapas.setAttribute('aria-expanded', abrir ? 'true' : 'false');
}
botonCapas.addEventListener('click', function () { abrirPanel(panel.hidden); });
document.getElementById('cerrar-capas').addEventListener('click', function () { abrirPanel(false); });
mapa.on('click', function () { abrirPanel(false); });

// ===== 9. Mi ubicación (punto azul) =====
// El primer toque busca la ubicación y centra el mapa; después el punto se va moviendo solo.
// Los toques siguientes vuelven a centrar el mapa en donde estás.
var ubicacion = { punto: null, ultima: null, buscando: false };
var botonUbicacion = crearBotonMapa('boton-ubicacion', 'Mostrar mi ubicación',
  '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="4" fill="currentColor"/>' +
  '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/>' +
  '<path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2"/></svg>',
  function () { tocarUbicacion(); });
var controlUbicacion = { boton: botonUbicacion };
// v104: botones para acercar y alejar, también en el celular (pedido del chofer), a la izquierda, arriba del velocímetro.
// Manejando no sueltan la cámara: cambian cuánto se acerca (nav.zoomExtra, se suma a zoomDeViaje).
(function () {
  var caja = document.createElement('div');
  caja.id = 'zoom-botones';
  caja.className = 'zoom-botones';
  caja.innerHTML = '<button type="button" data-z="1" aria-label="Acercar el mapa">+</button>' +
                   '<button type="button" data-z="-1" aria-label="Alejar el mapa">−</button>';
  document.body.appendChild(caja);
  caja.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-z]');
    if (!b) return;
    var paso = +b.getAttribute('data-z');
    if (typeof nav !== 'undefined' && nav.activo && !nav.libre) {
      nav.zoomExtra = Math.max(-3, Math.min(2.5, (nav.zoomExtra || 0) + paso * 0.75));
      if (anim.r === nav.r) { if (!anim.raf) anim.raf = requestAnimationFrame(cuadroViaje); }   // la cámara de viaje se acomoda sola
      else gl.easeTo({ zoom: zoomDeViaje(), duration: 300 });   // fuera de la ruta: solo el zoom
    } else {
      gl.easeTo({ zoom: gl.getZoom() + paso, duration: 250 });
    }
  });
})();
function ponerBrujula() {
  var g = mapa.getBearing();
  var girado = Math.abs(((g % 360) + 360) % 360) > 0.5 && Math.abs(((g % 360) + 360) % 360 - 360) > 0.5;
  controlBrujula.boton.classList.toggle('al-norte', !girado);
  controlBrujula.boton.firstChild.style.transform = 'rotate(' + g + 'deg)';
}
gl.on('rotate', ponerBrujula);
ponerBrujula();

// Círculo de la precisión del GPS (en metros)
function circuloGeo(ll, radio) {
  var pts = [], kx = 111320 * Math.cos(ll.lat * Math.PI / 180), ky = 110540;
  for (var i = 0; i <= 48; i++) {
    var a = i / 48 * 2 * Math.PI;
    pts.push([ll.lng + Math.cos(a) * radio / kx, ll.lat + Math.sin(a) * radio / ky]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
}

// v126: si hace más de 30 s que no llega una ubicación (túnel, el teléfono cortó el GPS), el punto se pone gris: ya no es
// "estás acá", es "estabas acá". Al tocar el botón de ubicación se vuelve a pedir.
setInterval(function () {
  if (!ubicacion.punto || !ubicacion.cuando) return;
  var viejo = Date.now() - ubicacion.cuando > 30000;
  if (viejo !== !!ubicacion.viejo) { ubicacion.viejo = viejo; ubicacion.punto.getElement().classList.toggle('viejo', viejo); }
}, 5000);
function tocarUbicacion() {
  if (ubicacion.ultima) {
    mapa.setView(ubicacion.ultima, Math.max(mapa.getZoom(), 16));
    if (ubicacion.viejo && navigator.geolocation && window.isSecureContext) {
      mapa.stopLocate();
      mapa.locate({ watch: true, enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
      mostrarMensaje('Buscando tu ubicación otra vez...'); ocultarMensajeLuego(4000);
    }
    return;
  }
  if (!navigator.geolocation) {
    mostrarMensaje('Este navegador no puede mostrar tu ubicación.', true);
    return;
  }
  if (!window.isSecureContext) {
    mostrarMensaje('La ubicación solo funciona cuando la página está publicada en internet (https). ' +
                   'En la PC con localhost sí anda.', true);
    return;
  }
  if (ubicacion.buscando) return;
  ubicacion.buscando = true;
  controlUbicacion.boton.classList.add('buscando');
  mostrarMensaje('Buscando tu ubicación...');
  mapa.locate({ watch: true, enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}

mapa.on('locationfound', function (e) {
  var primera = !ubicacion.ultima;
  ubicacion.ultima = e.latlng;
  ubicacion.cuando = Date.now();   // v126
  if (!ubicacion.punto) {
    var el = document.createElement('div');
    el.className = 'punto-ubicacion';
    // v103: navegando, camión en 3D: dos cajas (acoplado y cabina) con techo y costados, acostadas sobre el mapa
    el.innerHTML = '<i class="cam-acoplado"><b class="c3 izq"></b><b class="c3 der"></b><b class="c3 atras"></b><b class="c3 techo"></b></i>' +
                   '<i class="cam-cabina"><b class="c3 izq"></b><b class="c3 der"></b><b class="c3 atras"></b><b class="c3 frente"></b>' +
                   '<b class="c3 techo"></b></i>';
    // v94: 'viewport' = el camión se ve derecho aunque el mapa esté inclinado (acostado en 3D quedaba aplastado)
    ubicacion.punto = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' })
      .setLngLat([e.latlng.lng, e.latlng.lat]).addTo(gl);
  } else if (!(typeof nav !== 'undefined' && nav.activo)) ubicacion.punto.setLngLat([e.latlng.lng, e.latlng.lat]);
  // navegando no se dibuja el círculo de precisión (alrededor del camión molestaba)
  ponerDatos('precision', e.accuracy && !(typeof nav !== 'undefined' && nav.activo) ? [circuloGeo(e.latlng, e.accuracy)] : []);
  if (primera) {
    ubicacion.buscando = false;
    controlUbicacion.boton.classList.remove('buscando');
    controlUbicacion.boton.classList.add('activo');
    ocultarMensaje();
    mapa.setView(e.latlng, Math.max(mapa.getZoom(), 16));
  }
});

// --- Velocímetro (pedido del chofer, 20/11/2026) ---
// La velocidad la da el GPS del teléfono; si no la da, se calcula con las dos últimas ubicaciones.
// Arriba de 80 km/h (la máxima para camiones en ruta, Ley 24.449) el número se pone naranja.
var velocidad = { ult: null, timer: null };
mapa.on('locationfound', function (e) {
  var el = document.getElementById('velocimetro');
  if (!el) return;   // index.html viejo guardado en el celular
  var ahora = Date.now(), v = e.speed, u = velocidad.ult;
  if (v == null || isNaN(v) || v < 0) {
    v = null;
    if (u && ahora - u.t >= 1000 && ahora - u.t < 15000 && (e.accuracy || 99) <= 35) v = u.ll.distanceTo(e.latlng) / ((ahora - u.t) / 1000);
  }
  if (!u || ahora - u.t >= 1000) velocidad.ult = { ll: e.latlng, t: ahora };
  if (v == null) return;
  var kmh = v * 3.6;
  if (kmh > 200) return;   // salto del GPS
  if (kmh < 3) kmh = 0;
  velocidad.kmh = kmh;
  el.querySelector('b').textContent = Math.round(kmh);
  el.classList.toggle('rapido', kmh > 80.5);
  // con un radar adelante (navegando): rojo si vas más rápido que su máxima
  el.classList.toggle('pasado', !!(nav.activo && nav.limite && kmh > nav.limite + 1));
  el.hidden = false;
  document.body.classList.add('con-velocimetro');
  clearTimeout(velocidad.timer);
  velocidad.timer = setTimeout(function () {   // sin datos del GPS hace rato: se esconde
    el.hidden = true;
    document.body.classList.remove('con-velocimetro');
  }, 20000);
});

mapa.on('locationerror', function (e) {
  if (ubicacion.ultima) return;   // ya teníamos una ubicación; un error suelto no importa
  ubicacion.buscando = false;
  controlUbicacion.boton.classList.remove('buscando');
  mapa.stopLocate();
  var texto = e.code === 1
    ? (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
        ? 'No diste permiso para ver tu ubicación. En el iPhone: Ajustes → Privacidad y seguridad → Localización (que esté ' +
          'activada) → Sitios web de Safari → "Al usar la app". Después volvé a tocar el botón.'
        : 'No diste permiso para ver tu ubicación. Activalo en la configuración del navegador (ícono del candado, al lado de la dirección) y volvé a tocar el botón.')
    : e.code === 3
      ? 'Tardó demasiado en encontrar tu ubicación. Revisá que el GPS esté prendido y volvé a probar.'
      : 'No pude encontrar tu ubicación. Revisá que el GPS esté prendido y volvé a probar.';
  mostrarMensaje(texto, true);
  setTimeout(ocultarMensaje, e.code === 1 ? 15000 : 8000);
});

// ===== 9b. Ruta para mi camión =====
// Calcula la ruta con OpenRouteService (perfil camión, si hay clave en datos/ruta_config.json)
// o, si no hay clave o falla, con Valhalla (servidor público, perfil "truck").
// Los dos respetan las restricciones de OpenStreetMap con las medidas del camión.
// Después se revisa la ruta contra NUESTROS datos (pasos bajos calculados, reportes) y se avisa.
var ruta = {
  desde: null, hasta: null,            // { latlng, nombre }
  sinPeajes: leerGuardado('mapa-camiones:sin-peajes') === true,   // "Evitar peajes" (v77)
  marcas: { desde: null, hasta: null },
  linea: null, borde: null,
  tocando: null,                       // 'desde' | 'hasta' mientras se espera un toque en el mapa
  esperandoUbicacion: false,
  config: null,
  paradas: []                          // "Pasar por": ids 'p1', 'p2'... en orden; ruta[id] = { latlng, nombre }
};
var CAMION_ANCHO = 2.6;   // ancho legal; el formulario no lo pide


fetch('datos/ruta_config.json', { cache: 'no-cache' })
  .then(function (r) { return r.ok ? r.json() : null; })
  .then(function (c) { ruta.config = c; mostrarCortes(); if (zonasIndice.length) armarPanel(); })
  .catch(function () { /* sin config: se usa Valhalla */ });

var panelRuta = document.getElementById('panel-ruta');

function abrirPanelRuta(abrir) {
  if (!panelRuta) return;
  if (abrir) abrirPanel(false);
  panelRuta.hidden = !abrir;
  document.body.classList.toggle('ruta-abierta', !!abrir);
  marcarEscribiendo();
  if (abrir) {
    // el aviso de "casi no hay datos" va arriba y tapaba los casilleros A / B: se saca (ya está en Qué mostrar)
    var m = document.getElementById('mensaje');
    if (!m.hidden && zonasIndice.some(function (z) { return z.aviso && m.textContent.indexOf(z.aviso) !== -1; })) ocultarMensaje();
    prepararRuta();
  }
}
// Pasa el panel de ruta a "resultado" (tarjeta abajo, como Google Maps) o a "escribir" (arriba)
function modoResultado(si) {
  if (!panelRuta) return;
  panelRuta.classList.toggle('con-resultado', !!si);
  marcarEscribiendo();
  actualizarTrayecto();
}
// body.ruta-escribiendo = panel de ruta arriba: los mensajes van abajo (ver estilos.css)
function marcarEscribiendo() {
  document.body.classList.toggle('ruta-escribiendo', !!panelRuta && !panelRuta.hidden && !panelRuta.classList.contains('con-resultado'));
  medirHoja();
}
// Con la tarjeta de la ruta abajo (celular), los botones redondos (brújula, ubicación) y el crédito suben y quedan
// arriba de la tarjeta, como en Google Maps (antes quedaban tapados). --alto-hoja = alto de la tarjeta.
function medirHoja() {
  var alto = 0, barra = document.getElementById('nav-abajo');
  if (panelRuta && !panelRuta.hidden && panelRuta.classList.contains('con-resultado') && window.innerWidth <= 600) {
    alto = Math.round(panelRuta.getBoundingClientRect().height);
  }
  if (barra && !barra.hidden && window.innerWidth <= 600) alto = Math.round(barra.getBoundingClientRect().height);
  document.documentElement.style.setProperty('--alto-hoja', alto + 'px');
}
if (window.ResizeObserver && panelRuta) {
  var obsHoja = new ResizeObserver(medirHoja);
  obsHoja.observe(panelRuta);
  if (document.getElementById('nav-abajo')) obsHoja.observe(document.getElementById('nav-abajo'));
}
window.addEventListener('resize', medirHoja);
function actualizarTrayecto() {
  var b = document.getElementById('ruta-trayecto');
  var nums = '';
  ruta.paradas.forEach(function (c, i) { if (ruta[c]) nums += '<i class="ruta-marca parada">' + (i + 1) + '</i>'; });
  if (b) b.innerHTML = '<span class="ruta-marca desde">●</span><span>' + esc(ruta.desde ? ruta.desde.nombre : '¿Desde?') +
    '</span>' + nums + '<span class="ruta-marca hasta">⚑</span><span>' + esc(ruta.hasta ? ruta.hasta.nombre : '¿Hasta?') + '</span>';
  var t = document.getElementById('buscador-texto'), campo = document.getElementById('btn-buscar');
  if (t) t.textContent = ruta.hasta ? ruta.hasta.nombre : '¿A dónde vas?';
  if (campo) campo.classList.toggle('con-destino', !!ruta.hasta);
  // ✕ en la barra de arriba: sacar la ruta del mapa (antes no había forma clara de cancelarla)
  var cancelar = document.getElementById('btn-cancelar-ruta');
  if (cancelar) cancelar.hidden = !(ruta.hasta || ruta.opciones);
}
function cancelarRuta() {
  if (typeof nav !== 'undefined' && nav.activo) terminarNavegacion();
  borrarRuta();
  abrirPanelRuta(false);
  actualizarTrayecto();
  mostrarMensaje('Ruta cancelada.');
  ocultarMensajeLuego(2500);
}
if (document.getElementById('btn-cancelar-ruta')) document.getElementById('btn-cancelar-ruta').addEventListener('click', cancelarRuta);

// Para que sea rápido: al abrir, la salida es tu ubicación (si el GPS está disponible) y el cursor queda
// en "Hasta" con tus destinos recientes. Cuando están los dos puntos, la ruta se calcula sola.
function prepararRuta() {
  var enNav = typeof nav !== 'undefined' && nav.activo;
  if (!ruta.desde && !ruta.esperandoUbicacion && !enNav && window.isSecureContext && navigator.geolocation) {
    if (ubicacion.ultima) ponerPunto('desde', ubicacion.ultima, 'Mi ubicación');
    else { document.getElementById('ruta-desde').placeholder = 'Buscando tu ubicación...'; usarMiUbicacion(); }
  }
  if (!ruta.hasta && !enNav) {
    mostrarRecientes();
    setTimeout(function () { if (!panelRuta.hidden && !ruta.hasta) document.getElementById('ruta-hasta').focus(); }, 80);
  }
}

// Elegir un punto desde la pantalla (sugerencia, mapa, ubicación, recientes): si ya están los dos, calcula
function elegirPunto(cual, latlng, nombre) {
  // si elegiste otra salida mientras el GPS buscaba, cuando aparezca el GPS ya no la reemplaza
  if (cual === 'desde' && nombre !== 'Mi ubicación') ruta.esperandoUbicacion = false;
  ponerPunto(cual, latlng, nombre);
  ruta.paradas.forEach(function (c) { if (ruta[c]) ruta[c].pasada = false; });   // cambio a mano: vuelven a contar
  if (cual === 'hasta' && nombre && !/^Punto en el mapa/.test(nombre)) guardarReciente(nombre, latlng);
  if (ruta.desde && ruta.hasta) {
    if (panelRuta.hidden) abrirPanelRuta(true);
    calcularRuta();
  } else if (cual === 'hasta' && !ruta.desde && !ruta.esperandoUbicacion) {
    document.getElementById('ruta-desde').focus();
  }
}

// Destinos recientes (se guardan en el teléfono)
var CLAVE_RECIENTES = 'mapa-camiones:recientes';
function guardarReciente(nombre, latlng) {
  var ll = L.latLng(latlng);
  var lista = (leerGuardado(CLAVE_RECIENTES) || []).filter(function (r) {
    return r && r.nombre !== nombre && L.latLng(r.lat, r.lng).distanceTo(ll) > 30;
  });
  lista.unshift({ nombre: nombre, lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) });
  guardar(CLAVE_RECIENTES, lista.slice(0, 6));
}
// ===== v126: LUGARES GUARDADOS (el chofer va siempre a los mismos lugares: casa, la base, clientes, su parada). Se
// guardan en el teléfono ("mapa-camiones:favoritos", hasta 20) y aparecen primeros al tocar "¿A dónde vas?".
// Se guarda desde: la ☆ de un destino reciente, "☆ Guardar" en la tarjeta de la ruta, el dedo apretado en el mapa y el
// cartel de un negocio. "Casa" y "Base" hay uno solo de cada uno (el nuevo reemplaza al anterior).
var CLAVE_FAVORITOS = 'mapa-camiones:favoritos';
var TIPOS_FAVORITO = [['casa', '🏠', 'Casa'], ['base', '🏭', 'Base'], ['cliente', '📦', 'Cliente'], ['parada', '⛽', 'Parada'],
                      ['otro', '⭐', 'Otro lugar']];
var favoritoPendiente = null;
function leerFavoritos() {
  return (leerGuardado(CLAVE_FAVORITOS) || []).filter(function (f) {
    return f && f.nombre && typeof f.lat === 'number' && typeof f.lng === 'number';
  });
}
function favoritoEn(ll) {
  ll = L.latLng(ll);
  return leerFavoritos().filter(function (f) { return ll.distanceTo([f.lat, f.lng]) < 40; })[0] || null;
}
function ofrecerGuardarFavorito(ll, nombre) {
  ll = L.latLng(ll);
  var lugar = nombre && !/^Mi ubicaci/.test(nombre) ? String(nombre) : '';
  favoritoPendiente = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), lugar: lugar };
  abrirHoja('⭐ Guardar este lugar',
    '<p class="hv-ayuda">Después lo elegís con un toque en <b>"¿A dónde vas?"</b>. Queda guardado en este teléfono.</p>' +
    '<label class="hv-nombre">Nombre<input type="text" id="fav-nombre" maxlength="40" autocomplete="off" value="' +
    esc(lugar.split(', ')[0]) + '" placeholder="Ej.: Depósito de Pérez"></label>' +
    '<div class="hv-avisos">' + TIPOS_FAVORITO.map(function (t) {
      return '<button type="button" class="hv-aviso fav" data-accion="favorito" data-valor="' + t[0] + '"><b>' + t[1] +
             '</b><span>' + t[2] + '</span></button>';
    }).join('') + '</div>', 'avisar');
}
function guardarFavorito(tipo) {
  var t = TIPOS_FAVORITO.filter(function (x) { return x[0] === tipo; })[0], q = favoritoPendiente;
  if (!t || !q) return;
  var campo = document.getElementById('fav-nombre'), escrito = campo ? campo.value.trim() : '';
  var unico = tipo === 'casa' || tipo === 'base';
  var lista = leerFavoritos().filter(function (f) {
    return L.latLng(f.lat, f.lng).distanceTo([q.lat, q.lng]) >= 40 && !(unico && f.tipo === tipo);
  });
  var nombre = unico ? t[2] : (escrito || q.lugar.split(', ')[0] || t[2]);
  lista.unshift({ tipo: tipo, icono: t[1], nombre: nombre, lugar: q.lugar || escrito, lat: q.lat, lng: q.lng });
  guardar(CLAVE_FAVORITOS, lista.slice(0, 20));
  favoritoPendiente = null;
  cerrarHoja();
  mostrarMensaje(t[1] + ' Guardado como "' + nombre + '". Lo encontrás al tocar "¿A dónde vas?".');
  ocultarMensajeLuego(4000);
  refrescarFavoritos();
}
function borrarFavorito(lat, lng) {
  guardar(CLAVE_FAVORITOS, leerFavoritos().filter(function (f) { return !(f.lat === lat && f.lng === lng); }));
  refrescarFavoritos();
}
// Después de guardar o borrar: la lista de "¿A dónde vas?" (si está a la vista) y el botón de la tarjeta de la ruta
function refrescarFavoritos() {
  var campo = document.getElementById('ruta-hasta'), lista = document.getElementById('resultados-hasta');
  if (campo && lista && !lista.hidden && !campo.value.trim()) mostrarRecientes();
  var b = document.getElementById('guardar-destino');
  if (b && ruta.hasta) b.textContent = favoritoEn(ruta.hasta.latlng) ? '⭐ Guardado' : '☆ Guardar';
}
function mostrarRecientes() {
  var aca = ubicacion.ultima ? L.latLng(ubicacion.ultima) : null;
  var favs = leerFavoritos().map(function (f) {
    return { icono: f.icono || '⭐', tit: f.nombre, det: f.lugar && f.lugar !== f.nombre ? f.lugar : '', nombre: f.nombre,
             lat: f.lat, lng: f.lng, fav: true, d: aca ? aca.distanceTo([f.lat, f.lng]) : undefined };
  });
  var lista = (leerGuardado(CLAVE_RECIENTES) || []).filter(function (r) {
    return r && r.nombre && typeof r.lat === 'number' &&
           !favs.some(function (f) { return L.latLng(f.lat, f.lng).distanceTo([r.lat, r.lng]) < 40; });
  }).map(function (r) { return Object.assign({}, r, { guardable: true }); });
  if (!lista.length && !favs.length) { document.getElementById('resultados-hasta').hidden = true; return; }
  mostrarOpciones('hasta', favs.concat(lista), favs.length ? (lista.length ? 'Guardados y recientes' : 'Lugares guardados')
                                                           : 'Destinos recientes', '🕘 ');
}

// Lista de opciones debajo de un campo (sugerencias, resultados o recientes)
function mostrarOpciones(cual, opciones, titulo, icono) {
  var lista = document.getElementById('resultados-' + cual);
  lista.innerHTML = '';
  lista.hidden = false;
  if (titulo) {
    var t = document.createElement('li');
    t.className = 'ruta-cargando';
    t.textContent = titulo;
    lista.appendChild(t);
  }
  opciones.forEach(function (o) {
    var li = document.createElement('li');
    var b = document.createElement('button');
    b.type = 'button';
    // v124: renglón prolijo (ícono, nombre en negrita, dirección abajo en gris, distancia a la derecha). Antes era un
    // solo texto corrido ("nombre · dirección · a 4,1 km") que se partía en dos renglones.
    var txt = String(o.etiqueta || o.nombre || ''), tit = o.tit, det = o.det || '';
    if (!tit) { var coma = txt.indexOf(', '); tit = coma > 0 ? txt.slice(0, coma) : txt; det = coma > 0 ? txt.slice(coma + 2) : ''; }
    var dist = typeof o.d === 'number' && o.tit ? (o.d >= 10000 ? Math.round(o.d / 1000) + ' km' : textoDistancia(o.d)) : '';
    b.className = 'op';
    b.innerHTML = '<span class="op-icono">' + esc(String(o.icono || icono || '📍').trim()) + '</span>' +
      '<span class="op-texto"><b>' + esc(tit) + '</b>' + (det ? '<small>' + esc(det) + '</small>' : '') + '</span>' +
      (dist ? '<span class="op-dist">' + esc(dist) + '</span>' : '');
    b.addEventListener('click', function () { elegirPunto(cual, [o.lat, o.lng], o.nombre); });
    li.appendChild(b);
    if (o.fav || o.guardable) {   // v126: ✕ saca un lugar guardado; ☆ guarda un destino reciente
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'op-extra';
      x.textContent = o.fav ? '✕' : '☆';
      x.setAttribute('aria-label', o.fav ? 'Sacar de los lugares guardados' : 'Guardar este lugar');
      x.addEventListener('click', function () {
        if (o.fav) borrarFavorito(o.lat, o.lng); else ofrecerGuardarFavorito([o.lat, o.lng], o.nombre);
      });
      li.className = 'con-extra';
      li.appendChild(x);
    }
    lista.appendChild(li);
  });
}

var ControlRuta = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd: function () {
    var boton = L.DomUtil.create('button', 'boton-ruta');
    boton.type = 'button';
    boton.innerHTML = '<span aria-hidden="true">🧭</span> Ruta';
    boton.setAttribute('aria-label', 'Armar una ruta para mi camión');
    L.DomEvent.disableClickPropagation(boton);
    L.DomEvent.on(boton, 'click', function () { abrirPanelRuta(panelRuta.hidden); });
    return boton;
  }
});
// (el botón "Ruta" de abajo se reemplazó por "¿A dónde vas?" arriba)
var botonBuscar = document.getElementById('btn-buscar');
if (botonBuscar && panelRuta) botonBuscar.addEventListener('click', function () { abrirPanelRuta(true); });

// --- Elegir los puntos ---
function ponerPunto(cual, latlng, nombre) {
  ruta[cual] = { latlng: L.latLng(latlng), nombre: nombre || coordenadas(latlng) };
  var input = document.getElementById('ruta-' + cual);
  if (input) input.value = ruta[cual].nombre;
  actualizarTrayecto();
  var lista = document.getElementById('resultados-' + cual);
  if (lista) { lista.hidden = true; lista.innerHTML = ''; }
  if (ruta.marcas[cual]) ruta.marcas[cual].remove();
  var el = document.createElement('span');
  var esParada = cual !== 'desde' && cual !== 'hasta';
  el.className = 'ruta-marca ' + (esParada ? 'parada' : cual);
  // v107: salida = punto, llegada = bandera (las letras A, B, C son de las opciones de ruta)
  el.textContent = cual === 'desde' ? '●' : cual === 'hasta' ? '⚑' : String(ruta.paradas.indexOf(cual) + 1);
  ruta.marcas[cual] = new maplibregl.Marker({ element: el }).setLngLat([ruta[cual].latlng.lng, ruta[cual].latlng.lat]).addTo(gl);
}

function coordenadas(ll) {
  ll = L.latLng(ll);
  return 'Punto en el mapa (' + ll.lat.toFixed(4) + ', ' + ll.lng.toFixed(4) + ')';
}

function usarMiUbicacion() {
  if (ubicacion.ultima) { elegirPunto('desde', ubicacion.ultima, 'Mi ubicación'); return; }
  ruta.esperandoUbicacion = true;
  tocarUbicacion();
}
mapa.on('locationerror', function () {
  ruta.esperandoUbicacion = false;
  var i = document.getElementById('ruta-desde');
  if (i) i.placeholder = 'Calle y número, ciudad';
});
mapa.on('locationfound', function (e) {
  if (!ruta.esperandoUbicacion) return;
  ruta.esperandoUbicacion = false;
  if (nav.activo) return;   // ya está manejando: no se toca la ruta
  document.getElementById('ruta-desde').placeholder = 'Calle y número, ciudad';
  elegirPunto('desde', e.latlng, 'Mi ubicación');
});

function empezarATocar(cual) {
  ruta.tocando = cual;
  abrirPanelRuta(false);
  mostrarMensaje(cual === 'desde' ? 'Tocá en el mapa desde dónde salís.' : 'Tocá en el mapa adónde vas.');
}
mapa.on('click', function (e) {
  if (!ruta.tocando) return;
  var cual = ruta.tocando;
  ruta.tocando = null;
  e.tomado = true;   // este toque no abre carteles
  mapa.closePopup();
  ocultarMensaje();
  ponerPunto(cual, e.latlng);
  abrirPanelRuta(true);
  elegirPunto(cual, e.latlng);
});

// Buscar direcciones (v80).
// 1) Al instante, sin internet: provincias y ~300 ciudades del país (datos/ciudades.json, scripts/hacer_ciudades.py).
// 2) Photon (buscador de OpenStreetMap para sugerir al escribir), dos pedidos a la vez: ciudades y pueblos de todo el país
//    (sin mirar dónde estás) y calles / direcciones / lugares cerca de lo que se ve. Antes solo el 2.º: en Mar del Plata
//    "Catamarca", "Tucumán" o "Córdoba" daban solo la CALLE con ese nombre y nunca la provincia o la ciudad.
// 3) Enter / Buscar sin resultados, o "buscar más": Nominatim.
var sugerencia = { timer: null, ctrl: null };
var ciudades = { lista: null, pedido: null };
function sinTildes(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’´`]/g, '').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
}
function cargarCiudades() {
  if (!ciudades.pedido) {
    ciudades.pedido = fetch('datos/ciudades.json?v=' + VERSION_APP)
      .then(function (r) { if (!r.ok) throw new Error('ciudades ' + r.status); return r.json(); })
      .then(function (l) {
        l.forEach(function (e) { e.claves = [e.n].concat(e.a || []).map(sinTildes); });
        ciudades.lista = l;
        return l;
      })
      .catch(function () { ciudades.pedido = null; return []; });
  }
  return ciudades.pedido;
}
// opción para la lista: etiqueta (lo que se ve), nombre (lo que queda en el casillero) e ícono
function opcionCiudad(e) {
  if (e.prov) return { icono: '🗺️ ', etiqueta: e.n + ' (provincia) → ' + e.cap, nombre: e.cap + ', ' + e.n, lat: e.lat, lng: e.lng, ciudad: e.cap };
  var etiqueta = e.n + (e.p && e.p !== e.n ? ', ' + e.p : e.p ? ' (capital de la provincia)' : '') +
                 (e.a && e.a.length ? ' (' + e.a[0] + ')' : '');
  return { icono: '🏙️ ', etiqueta: etiqueta, nombre: e.n + (e.p && e.p !== e.n ? ', ' + e.p : ''), lat: e.lat, lng: e.lng, ciudad: e.n };
}
function ciudadesQueCoinciden(texto) {
  var t = sinTildes(texto);
  if (!ciudades.lista || t.length < 2) return [];
  var res = [];
  ciudades.lista.forEach(function (e) {
    var nivel = 9;
    e.claves.forEach(function (k) {
      if (k === t) nivel = Math.min(nivel, 0);                                    // igual
      else if (k.indexOf(t) === 0) nivel = Math.min(nivel, 1);                   // empieza igual
      else if (t.length >= 3 && (' ' + k).indexOf(' ' + t) >= 0) nivel = Math.min(nivel, 2);   // una palabra empieza igual
    });
    // provincias y capitales primero; después los nombres más cortos
    if (nivel < 9) res.push({ e: e, orden: nivel * 10 + (e.prov ? 0 : e.c ? 1 : 2) + e.n.length / 100 });
  });
  return res.sort(function (a, b) { return a.orden - b.orden; }).slice(0, 4).map(function (x) { return opcionCiudad(x.e); });
}

// ===== v126: BUSCAR POR MOJÓN ("ruta 14 km 300", "rn 9 km 1028"). datos/mojones.json (scripts/hacer_mojones.py): los
// mojones cargados en OpenStreetMap con su kilómetro y su ruta. HAY POCOS (unas 40 rutas bien cubiertas): se muestra solo
// si hay uno a 3 km o menos del pedido; si no, se avisa y se busca como siempre. Las rutas provinciales repiten número
// entre provincias: primero la más cercana a donde estás.
var mojones = { datos: null, pedido: null };
function pedidoDeMojon(texto) {
  var m = /^(ruta|rn|rp|autovia|au|r)\s*(nacional|provincial|nac|prov|n|p)?\s*(\d{1,4})\s*(?:km|kilometro|k)\s*(\d{1,4}(?: \d)?)$/.exec(sinTildes(texto));
  if (!m) return null;
  var tipo = m[1] === 'rn' || /^n/.test(m[2] || '') ? 'N' : m[1] === 'rp' || /^p/.test(m[2] || '') ? 'P' : '';
  return { tipo: tipo, numero: m[3], km: parseFloat(m[4].replace(' ', '.')) };
}
function buscarMojon(cual, texto, mj, inmediato) {
  var input = document.getElementById('ruta-' + cual), lista = document.getElementById('resultados-' + cual);
  lista.hidden = false;
  lista.innerHTML = '<li class="ruta-cargando">Buscando el mojón...</li>';
  if (!mojones.pedido) mojones.pedido = bajarJSON('mojones.json', true).then(function (d) { mojones.datos = d.rutas || {}; },
                                                                           function () { mojones.pedido = null; });
  mojones.pedido.then(function () {
    if (input.value.trim() !== texto) return;
    var c = puntoDeBusqueda(), aca = L.latLng(c.lat, c.lng), ops = [];
    (mj.tipo ? ['R' + mj.tipo] : ['RN', 'RP']).forEach(function (pre) {
      ((mojones.datos || {})[pre + mj.numero] || []).forEach(function (q) {
        if (Math.abs(q[0] - mj.km) > 3) return;
        var ll = L.latLng(q[1] / 1e5, q[2] / 1e5), ruta0 = pre + ' ' + mj.numero, justo = Math.abs(q[0] - mj.km) < 0.05;
        ops.push({ icono: '📍', tit: ruta0 + ' km ' + numero(q[0], 1, 0), nombre: ruta0 + ' km ' + numero(q[0], 1, 0),
                   det: justo ? 'Mojón de la ruta' : 'El mojón cargado más cercano al km ' + numero(mj.km, 1, 0),
                   lat: ll.lat, lng: ll.lng, d: aca.distanceTo(ll), dif: Math.abs(q[0] - mj.km) });
      });
    });
    // de cada lugar (la misma ruta en otra provincia queda lejos), el mojón más parecido al pedido; primero lo más cerca tuyo
    ops.sort(function (a, b) { return a.dif - b.dif; });
    var elegidos = [];
    ops.forEach(function (o) {
      if (!elegidos.some(function (x) { return L.latLng(x.lat, x.lng).distanceTo([o.lat, o.lng]) < 30000; })) elegidos.push(o);
    });
    elegidos.sort(function (a, b) { return a.d - b.d; });
    if (elegidos.length) { mostrarOpciones(cual, elegidos.slice(0, 4), 'Mojones del mapa'); return; }
    lista.innerHTML = '<li class="ruta-cargando">No tengo cargado ese mojón (en el mapa hay pocos). Busco el nombre...</li>';
    buscarPhoton(cual, texto, true);
  });
}

function sugerir(cual, inmediato) {
  var input = document.getElementById('ruta-' + cual);
  var lista = document.getElementById('resultados-' + cual);
  var texto = input.value.trim();
  clearTimeout(sugerencia.timer);
  if (texto.length < 2) {
    if (inmediato) { input.focus(); return; }
    if (cual === 'hasta' && !texto) mostrarRecientes(); else lista.hidden = true;
    return;
  }
  var mj = pedidoDeMojon(texto);   // v126: "ruta 14 km 300"
  if (mj) { buscarMojon(cual, texto, mj, inmediato); return; }
  // al instante: las ciudades y provincias de la lista propia
  var locales = ciudadesQueCoinciden(texto);
  if (locales.length) mostrarOpciones(cual, locales);
  else if (texto.length >= 3) { lista.hidden = false; lista.innerHTML = '<li class="ruta-cargando">Buscando...</li>'; }   // no dejar la lista de antes
  else lista.hidden = true;   // v124: con 2 letras y sin ciudad que coincida no queda la lista vieja
  if (!locales.length && !ciudades.lista) cargarCiudades().then(function () {
    if (input.value.trim() === texto) { var l = ciudadesQueCoinciden(texto); if (l.length) mostrarOpciones(cual, l); }
  });
  if (texto.length < 3 && !inmediato) return;
  sugerencia.timer = setTimeout(function () { buscarPhoton(cual, texto, inmediato); }, inmediato ? 0 : 250);
}

function etiquetaPhoton(p) {
  var partes = [];
  var calle = p.street ? p.street + (p.housenumber ? ' ' + p.housenumber : '') : '';
  if (p.name && p.name !== p.street) partes.push(p.name);
  if (calle) partes.push(calle);
  var lugar = p.city || p.town || p.village || p.district || p.county;
  if (lugar && partes.indexOf(lugar) === -1) partes.push(lugar);
  if (p.state && p.state !== lugar) partes.push(p.state);
  return partes.join(', ');
}
// cada palabra que escribiste tiene que ser el principio de alguna palabra del nombre ("Juan B Justo" no es "San Justo")
var PALABRAS_SUELTAS = { de: 1, del: 1, la: 1, las: 1, los: 1, el: 1 };
function coincidenPalabras(nombre, texto) {
  var n = sinTildes(nombre).split(' ');
  return sinTildes(texto).split(' ').every(function (w) {
    return !w || PALABRAS_SUELTAS[w] || n.some(function (x) { return x.indexOf(w) === 0; });
  });
}
function pedirPhoton(url, ctrl) {
  return fetch(url, ctrl ? { signal: ctrl.signal } : {})
    .then(function (r) { if (!r.ok) throw new Error('photon ' + r.status); return r.json(); })
    .then(function (d) {
      return (d.features || []).filter(function (f) { var cc = (f.properties || {}).countrycode; return !cc || cc === 'AR'; });
    });
}

// ===== v116: BUSCAR NEGOCIOS CERCA (pedido del chofer, 24/11/2026: "quiero ir a un McDonald's, que me aparezcan los que
// hay más cerca de donde estoy, poder elegir uno y que me lleve") =====
// Photon (datos de OpenStreetMap) con mucho peso a la cercanía + nuestros lugares útiles (gomerías y talleres de Overture,
// estaciones de la Secretaría de Energía). Se ordena por distancia desde donde estás (o desde la salida / el mapa).
function puntoDeBusqueda() {
  if (ubicacion.ultima) return L.latLng(ubicacion.ultima);
  if (ruta.desde && ruta.desde.latlng && ruta.desde.nombre !== 'Mi ubicación') return L.latLng(ruta.desde.latlng);
  return mapa.getCenter();
}
var CLAVES_NEGOCIO = { amenity: 1, shop: 1, tourism: 1, leisure: 1, craft: 1, office: 1, healthcare: 1 };
function esNegocio(p) { return !!CLAVES_NEGOCIO[p.osm_key] && !/^(parking_space|bench|waste_basket|toilets)$/.test(p.osm_value); }
var ICONOS_NEGOCIO = { fuel: '⛽', fast_food: '🍔', restaurant: '🍽️', cafe: '☕', tyres: '🛞', car_repair: '🔧', supermarket: '🛒',
                       convenience: '🛒', pharmacy: '💊', hospital: '🏥', clinic: '🏥', bank: '🏦', atm: '🏧', hotel: '🏨',
                       motel: '🏨', police: '👮', parking: '🅿️', truck_stop: '🚛', car_wash: '🧽', hardware: '🔩' };
function iconoNegocio(valor) { return (ICONOS_NEGOCIO[valor] || '🏪') + ' '; }
function direccionPhoton(p) {
  var calle = p.street ? p.street + (p.housenumber ? ' ' + p.housenumber : '') : '';
  var lugar = p.city || p.town || p.village || p.district || '';
  return [calle, lugar].filter(Boolean).join(', ');
}
function negocioCerrado(nombre, ll) {
  return (correccionesMapa.sacar || []).some(function (x) {
    return x.nombre && claveMarca(x.nombre) === claveMarca(nombre) && L.latLng(ll).distanceTo([x.lat, x.lon]) < 150;
  });
}
function opcionNegocio(nombre, icono, direccion, ll, desde) {
  var d = L.latLng(ll).distanceTo(desde);
  return { icono: icono, nombre: nombre + (direccion ? ', ' + direccion : ''), lat: ll.lat, lng: ll.lng, d: d, conDireccion: !!direccion, clave: sinTildes(nombre).replace(/[^a-z0-9]/g, ''),
           tit: nombre, det: direccion || '',   // v124: para el renglón de la lista
           etiqueta: nombre + (direccion ? ' · ' + direccion : '') + ' · a ' + textoDistancia(d) };
}
// Nuestros lugares útiles (los de las zonas ya cargadas) con ese nombre o de ese tipo ("gomería", "taller", "YPF")
var PALABRAS_TIPO = { gomeria: /^gomer|^neumat|^cubierta/, taller: /^taller|^mecanic/, combustible: /^estacion|^combustible|^nafta|^gasoil/,
                      parador: /^parador/, balanza: /^balanza/, estacionamiento: /^estacionamiento/ };
function lugaresQueCoinciden(texto, desde) {
  var t = sinTildes(texto), res = [];
  if (t.length < 3 || typeof gruposLugares === 'undefined') return res;
  Object.keys(gruposLugares).forEach(function (tipo) {
    var porTipo = PALABRAS_TIPO[tipo] && PALABRAS_TIPO[tipo].test(t);
    gruposLugares[tipo].eachLayer(function (l) {
      var p = l.feature.properties, c = l.feature.geometry.coordinates;
      var nombre = p.nombre || (LUGAR_POR_ID[tipo] && LUGAR_POR_ID[tipo].uno) || '';
      if (!porTipo && !(p.nombre && coincidenPalabras(p.nombre + ' ' + (p.marca || ''), texto))) return;
      var o = opcionNegocio(nombre, ((LUGAR_POR_ID[tipo] && LUGAR_POR_ID[tipo].icono) || '📍') + ' ', p.direccion || '',
                            { lat: c[1], lng: c[0] }, desde);
      if (o.d < 300000) res.push(o);
    });
  });
  return res;
}
// Ordena por distancia y saca los repetidos (el mismo negocio de Photon y de nuestros lugares: mismo nombre a < 80 m)
function juntarNegocios(lista) {
  lista.sort(function (a, b) { return a.d - b.d; });
  var res = [];
  lista.forEach(function (o) {
    var igual = res.filter(function (x) { return L.latLng(x.lat, x.lng).distanceTo([o.lat, o.lng]) < 80 &&
                                      (x.clave === o.clave || x.clave.indexOf(o.clave) === 0 || o.clave.indexOf(x.clave) === 0); })[0];
    if (!igual) { res.push(o); return; }
    // el mismo lugar de dos fuentes: queda el que dice la dirección (la distancia es la del más cercano)
    if (!igual.conDireccion && o.conDireccion) {
      igual.nombre = o.nombre; igual.conDireccion = true; igual.det = o.det;
      igual.etiqueta = o.etiqueta.replace(/ · a [^·]+$/, ' · a ' + textoDistancia(igual.d));
    }
  });
  return res;
}

// ===== v120: CADENAS CONOCIDAS AUNQUE ESTÉN MAL ESCRITAS (el chofer buscó "mac donals" y no salía nada) =====
// Se compara el texto sin espacios ni signos ("mac" = "mc"): igual, empieza igual (mientras escribís) o con 1–2 letras distintas.
var MARCAS = ["McDonald's", 'Burger King', 'Mostaza', 'Subway', 'KFC', "Wendy's", 'Starbucks', 'Havanna', 'Grido', 'Freddo',
              'Café Martínez', 'Pizza Hut', 'Bonafide', 'YPF', 'Shell', 'Axion', 'Puma', 'Gulf', 'Refinor', 'Dapsa', 'Voy',
              'Carrefour', 'Coto', 'Disco', 'Jumbo', 'Vea', 'Changomas', 'La Anónima', 'Día', 'Walmart', 'Makro', 'Vital', 'Maxiconsumo',
              'Diarco', 'Yaguar', 'Easy', 'Sodimac', 'Farmacity', 'Rapipago', 'Pago Fácil', 'Banco Nación', 'Banco Provincia',
              'Santander', 'Galicia', 'BBVA', 'Macro', 'Correo Argentino', 'OCA', 'Andreani', 'Mercado Libre', 'Full', 'Spot', 'Automóvil Club Argentino'];
var ALIAS_MARCAS = { mcdonalds: "McDonald's", mcdonald: "McDonald's", mcdonals: "McDonald's", mcdonal: "McDonald's",
                     macdonals: "McDonald's", burguerking: 'Burger King', burgerkin: 'Burger King', aca: 'Automóvil Club Argentino',
                     automovilclub: 'Automóvil Club Argentino', farmasity: 'Farmacity', farmacitty: 'Farmacity',
                     bancodelanacion: 'Banco Nación', bancodelaprovincia: 'Banco Provincia', supermercadodia: 'Día', laanonima: 'La Anónima' };
function claveMarca(t) { return sinTildes(t).replace(/\bmac\s*/g, 'mc').replace(/[^a-z0-9]/g, ''); }
function distanciaLetras(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  var ant = [], i, j;
  for (j = 0; j <= b.length; j++) ant[j] = j;
  for (i = 1; i <= a.length; i++) {
    var act = [i];
    for (j = 1; j <= b.length; j++) act[j] = Math.min(ant[j] + 1, act[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = act;
  }
  return ant[b.length];
}
var marcasClaves = null;
function marcaDe(texto) {
  var k = claveMarca(texto);
  if (k.length < 3) return null;
  if (!marcasClaves) {
    marcasClaves = MARCAS.map(function (m) { return [claveMarca(m), m]; });
    Object.keys(ALIAS_MARCAS).forEach(function (a) { marcasClaves.push([a, ALIAS_MARCAS[a]]); });
  }
  var mejor = null;
  marcasClaves.forEach(function (x) {
    var d = x[0] === k ? 0 : (k.length >= 4 && x[0].indexOf(k) === 0) ? 0.5 :
            // v124: más exigente (misma primera letra; 2 letras distintas solo en nombres largos): "garcia" daba Galicia,
            // "habana" Havanna, "vidal" Vital, "avion" Axion
            x[0].charAt(0) === k.charAt(0) && distanciaLetras(k, x[0]) <= (x[0].length >= 9 ? 2 : x[0].length >= 6 ? 1 : 0) ? 1 : 9;
    if (d < 9 && (!mejor || d < mejor.d)) mejor = { d: d, m: x[1] };
  });
  return mejor ? mejor.m : null;
}
// Lo que se le pide aparte al buscador: el nombre bien escrito de la cadena y la forma sin apóstrofo
function variantesDeBusqueda(texto) {
  var v = [], m = marcaDe(texto);
  function sumar(t) { if (t && t.toLowerCase() !== texto.toLowerCase() && v.indexOf(t) < 0) v.push(t); }
  if (m) { sumar(m); if (/['’´`]/.test(m)) sumar(m.replace(/['’´`]/g, '')); }
  if (/['’´`]/.test(texto)) sumar(texto.replace(/['’´`]/g, ''));
  return v.slice(0, 2);
}

// ===== v121: NEGOCIOS DE OVERTURE EN EL BUSCADOR (el chofer: "solo salen dos o tres McDonald's en Mar del Plata y hay
// más; si faltan esos deben faltar muchos más negocios"). OpenStreetMap tiene pocos negocios; Overture (Meta, Microsoft...)
// ~880.000 con dirección. datos/negocios.json = índice de pedazos (scripts/hacer_negocios.py); se bajan solo los pedazos de
// cerca de donde buscás (±6 km, máx. 6, ~100 KB cada uno). Funciona también sin señal si ya se bajaron.
var negociosOv = { indice: null, pedidoIndice: null, hojas: {}, pedidas: {} };
var CATEGORIAS_BUSCAR = [   // palabra que escribís → categorías de Overture
  [/^farmac/, /pharmacy/], [/^restaur|^parrill|^comida|^comer/, /restaurant|eatery|food_service|food_and_drink/],
  [/^hotel|^hosped|^alojam|^motel|^dormir/, /hotel|lodging|bed_and_breakfast/], [/^banco/, /bank/], [/^cajero/, /^atm$/],
  [/^hospital|^clinica|^guardia|^sanatorio/, /hospital|clinic/], [/^estacion|^nafta|^combust|^gasoil|^surtidor/, /gas_station/],
  [/^gomer|^neumat|^cubierta/, /tire/], [/^taller|^mecanic/, /automotive_service|automotive_repair|vehicle_service/],
  [/^ferret/, /hardware/], [/^cafe|^cafeteria/, /cafe|coffee/], [/^supermerc|^super$|^hiper/, /superstore|grocery|supermarket/],
  [/^almacen|^kiosco|^despensa/, /convenience/], [/^lavadero/, /laundry|car_wash/], [/^policia|^comisaria/, /police/],
  [/^estacionam|^playon/, /parking/], [/^correo/, /shipping|post/]
];
var TIPOS_OV = [   // categoría de Overture → [clave del ícono, emoji, nombre]
  [/fast_food/, 'rapida', '🍔', 'Comida rápida'], [/restaurant|eatery|food_service|food_and_drink/, 'comida', '🍽️', 'Restaurante'],
  [/gas_station/, 'nafta', '⛽', 'Estación de servicio'], [/pharmacy/, 'farmacia', '💊', 'Farmacia'],
  [/hotel|lodging|bed_and/, 'hotel', '🏨', 'Alojamiento'], [/hospital|clinic|medical/, 'salud', '🏥', 'Salud'],
  [/bank|financial/, 'banco', '🏦', 'Banco'], [/^atm$/, 'cajero', '🏧', 'Cajero'],
  [/superstore|grocery|food_and_beverage|convenience/, 'super', '🛒', 'Almacén / supermercado'], [/tire/, 'gomeria', '🛞', 'Gomería'],
  [/automotive|vehicle/, 'taller', '🔧', 'Taller / servicio del auto'], [/cafe|coffee/, 'cafe', '☕', 'Café'],
  [/parking/, 'parking', '🅿️', 'Estacionamiento'], [/police/, 'policia', '👮', 'Policía'], [/bar$|^bar_|pub/, 'bar', '🍺', 'Bar'],
  [/hardware/, 'ferreteria', '🔩', 'Ferretería']
];
var TIPO_OV_OTRO = [null, 'tienda', '🏪', 'Negocio'];
function tipoOverture(cat) {
  cat = cat || '';
  for (var i = 0; i < TIPOS_OV.length; i++) if (TIPOS_OV[i][0].test(cat)) return TIPOS_OV[i];
  return TIPO_OV_OTRO;
}
function iconoOverture(cat) { return tipoOverture(cat)[2] + ' '; }
function cargarIndiceNegocios() {
  if (!negociosOv.pedidoIndice) {
    negociosOv.pedidoIndice = bajarJSON('negocios.json', true).then(function (d) { negociosOv.indice = d; return d; },
      function (e) { negociosOv.pedidoIndice = null; throw e; });
  }
  return negociosOv.pedidoIndice;
}
function hojasNegociosCerca(c) {
  var d = negociosOv.indice;
  if (!d) return [];
  var m = 0.06;
  return d.hojas.filter(function (h) { return h[0] < c.lat + m && h[2] > c.lat - m && h[1] < c.lng + m && h[3] > c.lng - m; })
    .sort(function (a, b) {
      return Math.hypot((a[0] + a[2]) / 2 - c.lat, (a[1] + a[3]) / 2 - c.lng) - Math.hypot((b[0] + b[2]) / 2 - c.lat, (b[1] + b[3]) / 2 - c.lng);
    }).slice(0, 6);
}
// Baja (si falta) los pedazos de cerca de c; devuelve una promesa que se cumple cuando están todos
function cargarNegociosCerca(c) {
  return cargarIndiceNegocios().then(function () {
    var cats = negociosOv.indice.cat;
    return Promise.all(hojasNegociosCerca(c).map(function (h) {
      var a = h[4];
      if (!negociosOv.pedidas[a]) {
        negociosOv.pedidas[a] = bajarJSON('negocios/' + a, true).then(function (d) {
          // se preparan una sola vez: nombre para comparar y sus palabras
          negociosOv.hojas[a] = d.p.map(function (r) {
            var n = sinTildes(r[0]);
            return { n: r[0], k: claveMarca(r[0]), w: n.split(' '), cat: cats[r[1]] || '', lat: r[2] / 1e5, lng: r[3] / 1e5, dir: r[4] };
          });
        }, function (e) { delete negociosOv.pedidas[a]; console.warn(e); });
      }
      return negociosOv.pedidas[a];
    }));
  });
}
function negociosOvListos(c) {
  var hs = hojasNegociosCerca(c);
  return hs.length > 0 && hs.every(function (h) { return negociosOv.hojas[h[4]]; });
}
// Los negocios de Overture que coinciden con lo que escribiste (por cadena, por palabras del nombre o por tipo)
function buscarEnNegocios(texto, c) {
  var res = [];
  if (!negociosOv.indice) return res;
  var marca = marcaDe(texto), km = marca ? claveMarca(marca) : null;
  var palabras = sinTildes(texto).split(' ').filter(function (w) { return w && !PALABRAS_SUELTAS[w]; });
  if (!palabras.length) return res;
  var cat = null;
  CATEGORIAS_BUSCAR.forEach(function (x) { if (!cat && palabras.length === 1 && x[0].test(palabras[0])) cat = x[1]; });
  hojasNegociosCerca(c).forEach(function (h) {
    (negociosOv.hojas[h[4]] || []).forEach(function (r) {
      var ok = (km && r.k.indexOf(km) === 0) || (cat && cat.test(r.cat)) ||
               palabras.every(function (w) { return r.w.some(function (x) { return x.indexOf(w) === 0; }); });
      if (!ok || negocioCerrado(r.n, r)) return;
      var o = opcionNegocio(r.n, iconoOverture(r.cat), r.dir, r, c);
      o.ov = true;
      res.push(o);
    });
  });
  return res;
}
// v123: los negocios de Overture también se DIBUJAN (el chofer: "existen todos, lo que sí sigo sin verlos en el mapa").
// Con zoom ≥ ZOOM_NEGOCIOS_GL: los de la vista que no están ya en el mapa de fondo (mismo nombre a < 80 m) ni en los lugares
// útiles; navegando no (para que siga liviano).
var ZOOM_NEGOCIOS_GL = 15.5;
function capaNegocios(id, filtro, minzoom) {
  var letras = !!gl.getStyle().glyphs;   // el mapa de respaldo (OSM) no tiene letras
  return { id: id, type: 'symbol', source: 'negocios', minzoom: minzoom, filter: filtro,
    layout: Object.assign({ 'icon-image': ['get', 'ic'], 'icon-size': 0.62, 'icon-allow-overlap': false, 'icon-padding': 4,
                            'symbol-sort-key': ['get', 'pr'] },
                          letras ? { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11,
                            'text-offset': [0, 1.05], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 } : {}),
    paint: letras ? { 'text-color': fondo.oscuro ? '#b8c3d1' : '#5b6573', 'text-halo-color': fondo.oscuro ? '#141b26' : '#ffffff',
                      'text-halo-width': 1.2 } : {} };
}
var mapaNegocios = { timer: 0, firma: '' };
function actualizarNegociosMapa() {
  clearTimeout(mapaNegocios.timer);
  mapaNegocios.timer = setTimeout(armarNegociosMapa, 250);
}
function armarNegociosMapa() {
  if (gl.getZoom() < ZOOM_NEGOCIOS_GL - 0.3 || (typeof nav !== 'undefined' && nav.activo)) {
    if (mapaNegocios.firma) { mapaNegocios.firma = ''; ponerDatos('negocios', []); }
    return;
  }
  var c = gl.getCenter(), centro = { lat: c.lat, lng: c.lng };
  if (!negociosOvListos(centro)) {
    cargarNegociosCerca(centro).then(function () { if (negociosOvListos(centro)) actualizarNegociosMapa(); }).catch(function () {});
    return;
  }
  var b = gl.getBounds(), s = b.getSouth(), n = b.getNorth(), o = b.getWest(), e = b.getEast();
  var my = (n - s) * 0.25, mx = (e - o) * 0.25;
  s -= my; n += my; o -= mx; e += mx;
  // lo que ya dibuja el mapa de fondo (OpenStreetMap), para no repetir
  var yaEsta = {};
  if (gl.getSource('openmaptiles')) {
    gl.querySourceFeatures('openmaptiles', { sourceLayer: 'poi' }).forEach(function (f) {
      if (!f.properties.name || f.geometry.type !== 'Point') return;
      var k = claveMarca(f.properties.name), q = f.geometry.coordinates;
      (yaEsta[k] = yaEsta[k] || []).push(q);
    });
  }
  var lista = [];
  hojasNegociosCerca(centro).forEach(function (h) {
    (negociosOv.hojas[h[4]] || []).forEach(function (r) {
      if (r.lat < s || r.lat > n || r.lng < o || r.lng > e) return;
      var otros = yaEsta[r.k];
      if (otros && otros.some(function (q) { return Math.abs(q[1] - r.lat) < 0.0008 && Math.abs(q[0] - r.lng) < 0.001; })) return;
      if (negocioCerrado(r.n, r)) return;
      lista.push(r);
    });
  });
  // los más cerca del centro primero (si hay muchos, MapLibre esconde los que se pisan)
  lista.sort(function (a, b2) { return Math.hypot(a.lat - c.lat, a.lng - c.lng) - Math.hypot(b2.lat - c.lat, b2.lng - c.lng); });
  lista = lista.slice(0, 1500);
  var firma = lista.length + ':' + (lista[0] ? lista[0].k + lista[0].lat : '') + ':' + Math.round(s * 1000) + ':' + Math.round(o * 1000);
  if (firma === mapaNegocios.firma) return;
  mapaNegocios.firma = firma;
  ponerDatos('negocios', lista.map(function (r, i) {
    var t = tipoOverture(r.cat);
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
             properties: { name: r.n, cat: r.cat, dir: r.dir, ov: 1, ic: 'ic-n-' + t[1], pr: (t === TIPO_OV_OTRO ? 2000 : 0) + i } };
  }));
}
gl.on('moveend', actualizarNegociosMapa);

// Junta los de Overture con los otros: si ya está el mismo nombre a menos de 300 m (Overture corre las posiciones), queda el otro
function sumarOverture(lista, ovs) {
  var res = lista.slice();
  ovs.sort(function (a, b) { return a.d - b.d; }).slice(0, 60).forEach(function (o) {
    if (res.some(function (x) { return x.clave === o.clave && L.latLng(x.lat, x.lng).distanceTo([o.lat, o.lng]) < 300; })) return;
    res.push(o);
  });
  return res;
}

function buscarPhoton(cual, texto, conRespaldo) {
  var esParada = /^p\d/.test(cual);
  var lista = document.getElementById('resultados-' + cual);
  if (sugerencia.ctrl) sugerencia.ctrl.abort();
  var ctrl = sugerencia.ctrl = window.AbortController ? new AbortController() : null;
  var c = puntoDeBusqueda(), q = '&q=' + encodeURIComponent(texto);
  var ovAntes = negociosOvListos(c);
  if (!ovAntes && !esParada) cargarNegociosCerca(c).then(function () {
    // llegaron después de armar la lista: se vuelve a buscar (si seguís con el mismo texto)
    var input = document.getElementById('ruta-' + cual);
    if (input && input.value.trim() === texto && negociosOvListos(c) && sugerencia.ultimoArmado === texto) buscarPhoton(cual, texto, conRespaldo);
  }).catch(function () {});
  var base = 'https://photon.komoot.io/api/?bbox=-73.6,-55.1,-53.6,-21.7';
  var locales = ciudadesQueCoinciden(texto);
  if (conRespaldo && !locales.length) { lista.hidden = false; lista.innerHTML = '<li class="ruta-cargando">Buscando...</li>'; }
  var abortado = false;
  function nada(e) { if (e && e.name === 'AbortError') abortado = true; return null; }
  Promise.all([
    pedirPhoton(base + '&limit=10&osm_tag=place:city&osm_tag=place:town&osm_tag=place:village' + q, ctrl).catch(nada),
    // v116: location_bias_scale bajo = lo cercano pesa mucho más ("McDonald's" en Mar del Plata da los de Mar del Plata)
    pedirPhoton(base + '&limit=20&location_bias_scale=0.1&zoom=12&lat=' + c.lat.toFixed(4) + '&lon=' + c.lng.toFixed(4) + q, ctrl).catch(nada),
  ].concat(variantesDeBusqueda(texto).map(function (v) {
    // v120: "McDonald's" y "McDonalds" (en el mapa están de las dos formas) y las cadenas mal escritas ("mac donals")
    return pedirPhoton(base + '&limit=12&location_bias_scale=0.1&zoom=12&lat=' + c.lat.toFixed(4) + '&lon=' +
                       c.lng.toFixed(4) + '&q=' + encodeURIComponent(v), ctrl).catch(nada);
  }))).then(function (r) {
    if (abortado || document.getElementById('ruta-' + cual).value.trim() !== texto) return;   // ya escribió otra cosa
    var pueblos = r[0], extra = r.slice(1).filter(Boolean);
    var cerca = extra.length ? [].concat.apply([], extra) : null;
    if (!pueblos && !cerca) {   // los dos fallaron (¿sin señal?): quedan las de la lista propia
      var sinSenal = esParada ? [] : juntarNegocios(sumarOverture(lugaresQueCoinciden(marcaDe(texto) || texto, c), buscarEnNegocios(texto, c)));
      if (sinSenal.length) { mostrarOpciones(cual, locales.concat(sinSenal.slice(0, 10))); return; }   // v121
      if (conRespaldo && !locales.length) buscarNominatim(cual, texto);
      else if (!locales.length) lista.innerHTML = '<li class="ruta-cargando">No pude buscar. Revisá la conexión.</li>';
      return;
    }
    var vistos = {}, lugares = [], calles = [];
    function repetida(o) {
      // la misma ciudad que ya está en la lista (mismo nombre a menos de 15 km)
      return lugares.some(function (x) {
        return x.ciudad && sinTildes(x.ciudad) === sinTildes(o.ciudad) && L.latLng(x.lat, x.lng).distanceTo([o.lat, o.lng]) < 15000;
      });
    }
    locales.forEach(function (o) { vistos[o.etiqueta] = true; lugares.push(o); });
    (pueblos || []).forEach(function (f) {
      var p = f.properties || {};
      if (!p.name || !coincidenPalabras(p.name, texto)) return;
      var o = { icono: '🏙️ ', ciudad: p.name, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
      o.etiqueta = o.nombre = p.name + (p.state && p.state !== p.name ? ', ' + p.state : '');
      if (vistos[o.etiqueta] || repetida(o)) return;
      vistos[o.etiqueta] = true;
      lugares.push(o);
    });
    var negocios = [];   // v116: negocios (McDonald's, YPF, gomería...) ordenados por distancia
    (cerca || []).forEach(function (f) {
      var p = f.properties || {};
      if (p.osm_key === 'place' && /^(city|town|village|state)$/.test(p.osm_value)) return;   // ya están arriba
      var ll = { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
      if (esNegocio(p)) {
        if (!p.name || negocioCerrado(p.name, ll)) return;
        negocios.push(opcionNegocio(p.name, iconoNegocio(p.osm_value), direccionPhoton(p), ll, c));
        return;
      }
      if (/^(landuse|boundary|building)$/.test(p.osm_key)) return;
      var nombre = etiquetaPhoton(p);
      if (!nombre || vistos[nombre]) return;
      vistos[nombre] = true;
      calles.push({ icono: '📍 ', etiqueta: nombre, nombre: nombre, lat: ll.lat, lng: ll.lng });
    });
    var marcaTxt = marcaDe(texto);   // v124: lo que escribiste Y la cadena (antes, la cadena en lugar de lo escrito)
    negocios = juntarNegocios(negocios.concat(lugaresQueCoinciden(texto, c), marcaTxt ? lugaresQueCoinciden(marcaTxt, c) : []));
    if (!esParada) negocios = juntarNegocios(sumarOverture(negocios, buscarEnNegocios(texto, c)));   // v121
    sugerencia.ultimoArmado = texto;
    // con número ("Colón 2500") primero las direcciones; si no, primero ciudades y pueblos
    var res;
    var ciudadExacta = lugares.some(function (o) { return sinTildes(o.ciudad || o.nombre || '').indexOf(sinTildes(texto)) === 0; });
    if (/\d/.test(texto)) res = calles.slice(0, 5).concat(negocios.slice(0, 5), lugares.slice(0, 3));   // v124: + negocios ("ypf ruta 2")
    else if (esParada) res = lugares.length ? lugares.slice(0, 6) : calles.slice(0, 5);
    else if (negocios.length && !ciudadExacta) res = negocios.slice(0, 10).concat(lugares.slice(0, 2), calles.slice(0, 2));
    else res = lugares.slice(0, 4).concat(negocios.slice(0, 6), calles.slice(0, 3));
    if (!res.length) {
      if (conRespaldo) buscarNominatim(cual, texto);
      else lista.hidden = true;
      return;
    }
    mostrarOpciones(cual, res);
    // Photon a veces no conoce un lugar (ej. "Parque Industrial Mar del Plata"): opción de buscar con el otro buscador
    var li = document.createElement('li'), mas = document.createElement('button');
    mas.type = 'button';
    mas.className = 'ruta-buscar-mas';
    mas.textContent = '🔎 No está en la lista: buscar más';
    mas.addEventListener('click', function () { buscarNominatim(cual, texto); });
    li.appendChild(mas);
    lista.appendChild(li);
  });
}

function buscarNominatim(cual, texto) {
  var lista = document.getElementById('resultados-' + cual);
  lista.hidden = false;
  lista.innerHTML = '<li class="ruta-cargando">Buscando...</li>';
  var b = mapa.getBounds();
  var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&countrycodes=ar&accept-language=es' +
            '&viewbox=' + [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].map(function (n) { return n.toFixed(4); }).join(',') +
            '&q=' + encodeURIComponent(texto);
  var input = document.getElementById('ruta-' + cual);
  function vigente() { return input && input.value.trim() === texto && !lista.hidden; }
  fetch(url)
    .then(function (r) { if (!r.ok) throw new Error('buscador ' + r.status); return r.json(); })
    .then(function (res) {
      if (!vigente()) return;
      if (!res.length) {
        lista.innerHTML = '<li class="ruta-cargando">No encontré esa dirección. Probá con calle, número y ciudad, o tocá el lugar en el mapa.</li>';
        return;
      }
      // lo más cerca de lo que se ve, primero (Nominatim da primero lo "más importante", aunque esté en otra provincia)
      var centro = mapa.getCenter();
      mostrarOpciones(cual, res.map(function (r) {
        return { nombre: r.display_name.split(', ').slice(0, 4).join(', '), lat: parseFloat(r.lat), lng: parseFloat(r.lon) };
      }).sort(function (x, y) { return centro.distanceTo([x.lat, x.lng]) - centro.distanceTo([y.lat, y.lng]); }));
    })
    .catch(function () { if (vigente()) lista.innerHTML = '<li class="ruta-cargando">No pude buscar. Revisá la conexión.</li>'; });
}
function buscarDireccion(cual) { sugerir(cual, true); }

function prepararCampo(cual) {
  var campo = document.getElementById('ruta-' + cual);
  campo.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); buscarDireccion(cual); }
  });
  campo.addEventListener('input', function () { sugerir(cual, false); });
  campo.addEventListener('focus', cargarCiudades);
  if (!/^p\d/.test(cual)) campo.addEventListener('focus', function () { cargarNegociosCerca(puntoDeBusqueda()).catch(function () {}); });   // v121   // la lista de ciudades (20 KB) se baja la primera vez que se toca
  // al tocar el campo: elegir todo (para escribir encima) y, si "Hasta" está vacío, mostrar los recientes
  campo.addEventListener('focus', function () {
    if (/^Mi ubicación$|^Punto en el mapa/.test(campo.value)) campo.select();
    if (cual === 'hasta' && !campo.value.trim()) mostrarRecientes();
  });
}

// --- "Pasar por" (20/11/2026, pedido del chofer: "yo voy por ruta 2, la 7, la 51, la 9 hasta Córdoba y la 60") ---
// Hasta 5 lugares entre A y B. La ruta se arma por partes (A → 1 → 2 → ... → B), cada parte con el mismo cálculo
// de siempre (esquiva lo rojo, viajes largos por partes) y después se revisa entera.
var MAX_PARADAS = 5, numeroParada = 0;
function agregarParada(sinFoco) {
  if (ruta.paradas.length >= MAX_PARADAS) return null;
  var cual = 'p' + (++numeroParada);
  ruta.paradas.push(cual);
  var fila = document.createElement('div');
  fila.className = 'ruta-fila ruta-fila-parada';
  fila.id = 'fila-' + cual;
  fila.innerHTML = '<span class="ruta-marca parada" aria-hidden="true"></span>' +
    '<input id="ruta-' + cual + '" type="search" placeholder="Pasar por (ciudad, pueblo...)" aria-label="Pasar por" ' +
    'enterkeyhint="search" autocomplete="off">' +
    '<button type="button" class="boton-icono" aria-label="Sacar este lugar">✕</button>';
  var lista = document.createElement('ul');
  lista.id = 'resultados-' + cual;
  lista.className = 'ruta-resultados';
  lista.hidden = true;
  var cont = document.getElementById('ruta-paradas');
  cont.appendChild(fila);
  cont.appendChild(lista);
  fila.querySelector('button').addEventListener('click', function () { sacarParada(cual); });
  prepararCampo(cual);
  numerarParadas();
  document.getElementById('agregar-parada').hidden = ruta.paradas.length >= MAX_PARADAS;
  if (sinFoco) return cual;
  if (panelRuta.classList.contains('con-resultado')) modoResultado(false);
  document.getElementById('ruta-' + cual).focus();
  return cual;
}
function sacarParada(cual, sinCalcular) {
  var habia = !!ruta[cual];
  ruta.paradas = ruta.paradas.filter(function (c) { return c !== cual; });
  if (ruta.marcas[cual]) ruta.marcas[cual].remove();
  delete ruta.marcas[cual];
  delete ruta[cual];
  ['fila-', 'resultados-'].forEach(function (pre) { var e = document.getElementById(pre + cual); if (e) e.remove(); });
  numerarParadas();
  var boton = document.getElementById('agregar-parada');
  if (boton) boton.hidden = false;
  actualizarTrayecto();
  if (habia && !sinCalcular && ruta.desde && ruta.hasta) calcularRuta();
}
function numerarParadas() {
  ruta.paradas.forEach(function (c, i) {
    var f = document.getElementById('fila-' + c);
    if (f) f.querySelector('.ruta-marca').textContent = i + 1;
    if (ruta.marcas[c]) ruta.marcas[c].getElement().textContent = i + 1;
  });
}
// las que tienen lugar elegido y todavía no se pasaron (navegando)
function paradasElegidas() {
  return ruta.paradas.filter(function (c) { return ruta[c] && !ruta[c].pasada; }).map(function (c) { return ruta[c]; });
}
// Navegando, al recalcular: las paradas que quedaron atrás (más cerca del comienzo de la ruta que vos) no se repiten
function marcarParadasPasadas(pos) {
  var r = ruta.linea;
  if (!r || !ruta.paradas.length) return;
  function indice(ll) {
    var mejor = 0, d = Infinity;
    for (var i = 0; i < r.puntos.length; i++) { var x = ll.distanceTo(r.puntos[i]); if (x < d) { d = x; mejor = i; } }
    return mejor;
  }
  var yo = indice(L.latLng(pos));
  ruta.paradas.forEach(function (c) { if (ruta[c] && indice(ruta[c].latlng) <= yo) ruta[c].pasada = true; });
}

if (panelRuta) {
  document.getElementById('cerrar-ruta').addEventListener('click', function () { abrirPanelRuta(false); });
  document.getElementById('desde-ubicacion').addEventListener('click', usarMiUbicacion);
  ['desde', 'hasta'].forEach(function (cual) {
    var bBuscar = document.querySelector('[data-buscar="' + cual + '"]'), bTocar = document.querySelector('[data-tocar="' + cual + '"]');
    if (bBuscar) bBuscar.addEventListener('click', function () { buscarDireccion(cual); });
    if (bTocar) bTocar.addEventListener('click', function () { empezarATocar(cual); });
    prepararCampo(cual);
  });
  if (document.getElementById('agregar-parada')) document.getElementById('agregar-parada').addEventListener('click', agregarParada);
  // v77: "Evitar peajes" (queda recordado). Al cambiarlo con una ruta armada, se recalcula.
  var cPeajes = document.getElementById('sin-peajes');
  if (cPeajes) {
    cPeajes.checked = ruta.sinPeajes;
    cPeajes.addEventListener('change', function () {
      ruta.sinPeajes = cPeajes.checked;
      guardar('mapa-camiones:sin-peajes', ruta.sinPeajes);
      if (ruta.desde && ruta.hasta && !nav.activo) calcularRuta();
    });
  }
  var bCalcular = document.getElementById('calcular-ruta');
  if (bCalcular) bCalcular.addEventListener('click', calcularRuta);
  document.getElementById('borrar-ruta').addEventListener('click', cancelarRuta);
  // "A ... B ...": volver a escribir la salida o la llegada
  var trayecto = document.createElement('button');
  trayecto.type = 'button'; trayecto.id = 'ruta-trayecto'; trayecto.className = 'ruta-trayecto';
  trayecto.setAttribute('aria-label', 'Cambiar la salida o la llegada');
  trayecto.addEventListener('click', function () {
    modoResultado(false);
    var h = document.getElementById('ruta-hasta'); h.focus(); h.select();
  });
  panelRuta.insertBefore(trayecto, document.getElementById('ruta-resultado'));
  actualizarTrayecto();
}

// --- Calcular ---
// OpenRouteService no deja esquivar zonas en viajes de más de 150 km. En un viaje largo se pide el
// recorrido entero sin esquivar y después se recalculan la salida y la llegada (los primeros y los
// últimos ~40 km, donde están las ciudades y sus prohibiciones) esquivando lo que haga falta.
var VIAJE_LARGO_KM = 110;      // distancia en línea recta a partir de la cual se arma por partes
var TRAMO_CIUDAD_KM = 40;

function calcularRuta() {
  var salida = document.getElementById('ruta-resultado');
  if (!camion) { abrirVentanaCamion(); return; }
  if (!ruta.desde || !ruta.hasta) {
    salida.hidden = false;
    salida.innerHTML = '<p class="ruta-aviso">Elegí desde dónde salís y adónde vas.</p>';
    return;
  }
  salida.hidden = false;
  if (!zonasIndice.length) {
    salida.innerHTML = '<div class="ruta-peligro"><b>No pude cargar los datos del mapa</b>, así que no puedo revisar ' +
      'ninguna ruta. Revisá la conexión y recargá la página.</div>';
    if (ruta.alTerminarCalculo) { var f0 = ruta.alTerminarCalculo; ruta.alTerminarCalculo = null; f0(false); }
    return;
  }
  salida.innerHTML = '<p class="ruta-cargando">Buscando caminos para tu camión...</p>';
  modoResultado(true);
  ocultarSeguirViaje();   // v113
  var numero = ruta.numeroCalculo = (ruta.numeroCalculo || 0) + 1;
  var desde = ruta.desde.latlng, hasta = ruta.hasta.latlng;
  var largo = desde.distanceTo(hasta) / 1000 > VIAJE_LARGO_KM;
  var paradas = paradasElegidas();
  decidirEvitarCapital(desde, hasta, paradas);

  // v124: los pasos del cálculo escriben "Buscando...", "Esquivando..." en la tarjeta. Si mientras tanto se pidió OTRA
  // ruta (o este cálculo ya terminó / falló), no pueden escribir más: antes un cálculo viejo borraba la tarjeta del nuevo
  // (con su botón Ir) y quedaba "Buscando..." para siempre.
  var terminado = false, salidaReal = salida;
  salida = { nodeType: 1 };
  Object.defineProperty(salida, 'innerHTML', {
    set: function (h) { if (!terminado && numero === ruta.numeroCalculo) salidaReal.innerHTML = h; },
    get: function () { return salidaReal.innerHTML; }
  });

  (paradas.length ? calcularConParadas([ruta.desde].concat(paradas, [ruta.hasta]), salida)
   : (largo ? cargarZonasEnRutas([[[desde.lat, desde.lng]], [[hasta.lat, hasta.lng]]])
            : cargarZonasEn(L.latLngBounds([desde, hasta]).pad(0.1)))
    .then(function () {
      if (!largo) return calcularTramo(desde, hasta, salida, true);
      return calcularViajeLargo(desde, hasta, salida, numero);
    }))
    .then(function (caminos) {
      terminado = true;
      if (numero !== ruta.numeroCalculo) return;   // hay un cálculo más nuevo: este ya no sirve
      ruta.opciones = elegirOpciones(caminos);
      mostrarRuta(0, !!ruta.alTerminarCalculo);
      terminoCalculo(true);
      // v78: los lugares de las ciudades del camino llegan después (para no demorar la ruta) y se rearma la lista
      var elegida = ruta.opciones[0], faltan = zonasEnRutas([elegida.puntos]).filter(function (z) { return !zonasExtras[z.id]; });
      if (faltan.length) Promise.all(faltan.map(cargarZona)).then(function () {
        if (numero === ruta.numeroCalculo && !nav.activo && ruta.opciones && ruta.opciones[ruta.elegida || 0]) mostrarRuta(ruta.elegida || 0, true);
      });
    })
    .catch(function (e) {
      terminado = true;
      if (numero !== ruta.numeroCalculo) return;
      console.error(e);
      salida = salidaReal;
      // no queda dibujado un borrador sin revisar: navegando, la ruta que se sigue; si no, nada
      if (nav.activo && nav.r) ponerDatos('ruta', [{ type: 'Feature', properties: { t: 'p' },
        geometry: { type: 'LineString', coordinates: nav.r.puntos.map(function (q) { return [q[1], q[0]]; }) } }]);
      else quitarLineasRuta();
      salida.innerHTML = '<p class="ruta-aviso">' + esc(e.mensaje || 'No pude calcular la ruta. Revisá la conexión y probá de nuevo en un rato.') + '</p>';
      terminoCalculo(false);
    });
  function terminoCalculo(ok) {
    var f = ruta.alTerminarCalculo;
    ruta.alTerminarCalculo = null;
    if (f) f(ok);
  }
}

// Ruta que pasa por lugares elegidos: una parte por vez (así no se le pide todo junto al servicio de rutas)
function calcularConParadas(puntos, salida) {
  var n = puntos.length - 1, listas = 0;
  salida.innerHTML = '<p class="ruta-cargando">Buscando el camino (' + n + ' partes)...</p>';
  // de a 2 partes a la vez (antes, una por una: tardaba mucho más; todas juntas pasan el límite de pedidos por
  // minuto de OpenRouteService y caen al servicio de respaldo, que elige peor)
  var partes = [], siguiente = 0, roto = false, nCalc = ruta.numeroCalculo;
  function trabajar() {
    var k = siguiente++;
    if (k >= n || roto || nCalc !== ruta.numeroCalculo) return Promise.resolve();   // v124: si una parte falló, no seguir pidiendo
    return mejorCaminoEntre(puntos[k].latlng, puntos[k + 1].latlng, {}).then(function (c) {
      partes[k] = c;
      listas++;
      salida.innerHTML = '<p class="ruta-cargando">Buscando el camino: ' + listas + ' de ' + n + ' partes listas...</p>';
      return trabajar();
    }, function (e) { roto = true; throw e; });
  }
  return Promise.all([trabajar(), trabajar()]).then(function () { return [unirPartes(partes)]; });
}
function mejorCaminoEntre(a, b, salida) {
  if (a.distanceTo(b) / 1000 > VIAJE_LARGO_KM) {
    return cargarZonasEnRutas([[[a.lat, a.lng]], [[b.lat, b.lng]]])
      .then(function () { return calcularViajeLargo(a, b, salida); })
      .then(function (cs) { return cs[0]; });
  }
  return cargarZonasEn(L.latLngBounds([a, b]).pad(0.1))
    .then(function () { return calcularTramo(a, b, salida, false); })
    .then(function (cs) { return elegirOpciones(cs)[0]; });
}
function unirPartes(partes) {
  var c = { puntos: [], pasos: [], km: 0, segundos: 0, vueltas: 0, kmChicas: 0, esquivados: 0, servicio: '', largo: true };
  partes.forEach(function (p, k) {
    var base = c.puntos.length;
    // sin el "llegaste" de cada lugar intermedio; la parte siguiente no "sale", sigue
    var pasos = k === partes.length - 1 ? p.pasos : p.pasos.slice(0, -1);
    pasos.forEach(function (s, j) {
      c.pasos.push(Object.assign({}, s, {
        ini: s.ini == null ? null : s.ini + base,
        texto: k > 0 && j === 0 ? String(s.texto).replace(/^Sal[ií] /, 'Seguí ') : s.texto
      }));
    });
    c.puntos = c.puntos.concat(p.puntos);
    c.km += p.km;
    c.segundos += p.segundos;
    c.vueltas += p.vueltas || 0;
    c.kmChicas = c.kmChicas == null || p.kmChicas == null ? null : c.kmChicas + p.kmChicas;
    c.esquivados += p.esquivados || 0;
    String(p.servicio || '').split(' y ').forEach(function (sv) {
      if (sv && c.servicio.indexOf(sv) === -1) c.servicio += (c.servicio ? ' y ' : '') + sv;
    });
  });
  c.avisos = revisarRuta(c.puntos, c.pasos);
  c.rojos = c.avisos.filter(function (x) { return x.rojo; }).length;
  c.sinRevisar = zonasSinCargarEnRutas([c.puntos]);
  return c;
}

// Pide el camino entre a y b (hasta 3 opciones)
function pedirCaminos(a, b, evitar, conAlternativas) {
  var clave = ruta.config && ruta.config.ors_clave;
  // si OpenRouteService dijo que se terminó el cupo, se va directo a Valhalla un rato
  // (403 = cupo del día o clave mala: 15 minutos; 429 = demasiados pedidos por minuto: 1 minuto; sin respuesta
  // legible —cuando se queda sin cupo contesta sin permiso CORS y el navegador lo ve como "Failed to fetch"—: 2 minutos)
  if (clave && ruta.orsHasta && Date.now() < ruta.orsHasta) clave = null;
  if (clave && evitar && evitar.indexOf(ANILLO_CAPITAL) >= 0) clave = null;   // v125: no acepta áreas tan grandes (se perdían 2 pedidos)
  if (clave && evitar && evitar.length && L.latLng(a || ruta.desde.latlng).distanceTo(b || ruta.hasta.latlng) > 140000) clave = null;
  // v74: si OpenRouteService no está (cupo del día gastado, caído), TomTom (también calcula para camión; 20.000
  // rutas gratis por mes con la cuenta del chofer) y recién después Valhalla (el de respaldo, que respeta menos)
  function respaldo() {
    if (!claveTomTom() || (ruta.tomtomHasta && Date.now() < ruta.tomtomHasta)) return rutaValhalla(evitar, a, b);
    return rutaTomTom(evitar, a, b, conAlternativas).catch(function (e) {
      console.warn('TomTom falló:', e.message);
      if (/ (403|429)$/.test(e.message)) ruta.tomtomHasta = Date.now() + 15 * 60 * 1000;
      return rutaValhalla(evitar, a, b);
    });
  }
  return clave
    ? rutaORS(clave, evitar, !conAlternativas, a, b).catch(function (e) {
        console.warn('OpenRouteService falló:', e.message);
        if (/ 403$/.test(e.message)) ruta.orsHasta = Date.now() + 15 * 60 * 1000;
        if (/ 429$/.test(e.message)) ruta.orsHasta = Date.now() + 60 * 1000;
        if (e instanceof TypeError) ruta.orsHasta = Date.now() + 2 * 60 * 1000;
        // v124: si tardó demasiado o el servidor está con problemas, 2 minutos con los otros servicios (antes cada etapa
        // de un viaje largo volvía a esperarlo 30 s)
        if ((e && e.name === 'AbortError') || / 5\d\d$/.test(e.message || '')) ruta.orsHasta = Date.now() + 2 * 60 * 1000;
        return respaldo();
      })
    : respaldo();
}

// v84: un viaje largo DE PASO no cruza la Capital. Probado el 21/11/2026: Mar del Plata → Rosario entraba por la
// autopista La Plata y, para esquivar 89 lugares prohibidos para camiones, iba 13 km por Palermo, Av. Santa Fe y
// Cabildo (con una vuelta en U). El chofer va por la 2, la 7, la 51...: por afuera. Solo si el viaje tiene más de
// 100 km y ni la salida, ni la llegada, ni las paradas están en la Capital (rectángulo con un poco de margen).
var CAPITAL = L.latLngBounds([[-34.7058, -58.5315], [-34.5266, -58.3351]]);
var ANILLO_CAPITAL = (function () {   // más de 5 vértices: los servicios lo toman como zona, no como un lugar chico
  var s = -34.7058, n = -34.5266, w = -58.5315, e = -58.3351, mlat = (s + n) / 2, mlng = (w + e) / 2;
  return [[w, s], [mlng, s], [e, s], [e, mlat], [e, n], [mlng, n], [w, n], [w, mlat], [w, s]];
})();
function decidirEvitarCapital(desde, hasta, paradas) {
  var puntos = [desde, hasta].concat((paradas || []).map(function (p) { return p.latlng; })).filter(Boolean);
  var margen = CAPITAL.pad(0.05);
  ruta.evitarCapital = L.latLng(desde).distanceTo(hasta) > 100000 &&
    !puntos.some(function (p) { return margen.contains(L.latLng(p)); });
}

// Rojos que se pueden esquivar (los que tienen horario no: ver revisarRuta)
function rojosEsquivables(avisos) {
  return (avisos || []).filter(function (x) {
    return x.rojo && !(x.capa && x.capa.feature && x.capa.feature.properties.horario);
  }).length;
}

// Zonas prohibidas (ordenanzas) para este camión, salvo las que tienen adentro la salida o la llegada
function zonasProhibidasEntre(a, b) {
  var zonas = [], claves = {};
  if (ruta.evitarCapital && !CAPITAL.contains(a) && !CAPITAL.contains(b) && L.latLngBounds([a, b]).pad(0.3).intersects(CAPITAL)) {
    zonas.push(ANILLO_CAPITAL);
    claves['zona#capital'] = true;
  }
  if (grupos.prohibido) grupos.prohibido.eachLayer(function (l) {
    if (l.feature.geometry.type !== 'Polygon' || evaluar(l.feature.properties).estado !== 'no') return;
    var anillo = l.feature.geometry.coordinates[0];
    if (dentroDeAnillo([a.lng, a.lat], anillo) || dentroDeAnillo([b.lng, b.lat], anillo)) return;
    zonas.push(anillo);
    claves['zona#' + L.stamp(l)] = true;
  });
  return { zonas: zonas, claves: claves };
}

// Los servicios de rutas solo esquivan lo que está cargado en OpenStreetMap. Si TODOS los caminos pasan
// por algo que en NUESTRO mapa es rojo para este camión (pasos bajos calculados, reportes aprobados,
// zonas de ordenanzas), se vuelve a pedir esquivando esos lugares. Hasta 4 vueltas.
function calcularTramo(a, b, salida, conAlternativas) {
  var MAX_VUELTAS = 4;
  var inicio = zonasProhibidasEntre(a, b);
  var ultimoEvitar = inicio.zonas;
  function revisarCaminos(caminos) {
    var listas = caminos.map(function (c) { return c.puntos; });
    return Promise.all([cargarZonasEnRutas(listas), cargarCortesEn(listas), cargarPaisEnRutas(listas)]).then(function () {
      caminos.forEach(function (c) {
        c.avisos = revisarRuta(c.puntos, c.pasos);
        c.rojos = c.avisos.filter(function (x) { return x.rojo; }).length;
        // lugares que se pidió esquivar y por los que este camino ya no pasa
        c.esquivados = Object.keys(lugares).filter(function (k) {
          return !c.avisos.some(function (x) { return x.clave === k && x.rojo; });
        }).length;
        c.sinRevisar = zonasSinCargarEnRutas([c.puntos]);
      });
      return caminos;
    });
  }
  // Pedido del chofer (20/11/2026): "no mandar por calles de adentro, un camión grande no puede ir por ahí".
  // Si el mejor camino usa calles de barrio en el MEDIO del viaje (no al salir ni al llegar, donde a veces no queda
  // otra), se pide otra vez prohibiendo esas calles; queda el que tenga mejor puntaje (las calles de barrio pesan mucho).
  function salirDeLosBarrios(caminos, vueltas) {
    var mejor = elegirOpciones(caminos.slice())[0];
    var cuadros = cuadradosCallesChicas(mejor);
    if (!cuadros.length || vueltas >= 2) return caminos;
    if (salida) salida.innerHTML = '<p class="ruta-cargando">El camino entraba por calles de barrio. Buscando uno por avenidas y rutas...</p>';
    var clave = ruta.config && ruta.config.ors_clave;
    if (!clave || (ruta.orsHasta && Date.now() < ruta.orsHasta)) return caminos;   // solo OpenRouteService dice qué calles son de barrio
    ultimoEvitar = ultimoEvitar.concat(cuadros);
    return rutaORS(clave, ultimoEvitar, !conAlternativas, a, b).then(function (nuevos) {
      nuevos = nuevos.filter(function (c) { return c.chicas; });   // solo los que dicen por qué calles van
      if (!nuevos.length) return caminos;
      return revisarCaminos(nuevos).then(function (nuevos) { return salirDeLosBarrios(caminos.concat(nuevos), vueltas + 1); });
    }, function () { return caminos; });
  }
  function vuelta(n, evitar, claves, anteriores) {
    ultimoEvitar = evitar;
    return pedirCaminos(a, b, evitar, conAlternativas).then(revisarCaminos).then(function (caminos) {
      var limpios = caminos.filter(function (c) { return !c.avisos.some(function (x) { return x.zonas && x.zonas.length; }); });
      // v74: TomTom acepta solo 10 rectángulos para esquivar: si desde la 2.ª vuelta todavía no hay un camino limpio,
      // se pide también a Valhalla (acepta 50 lugares) y se elige entre todos
      if (!limpios.length && n >= 2 && /^TomTom/.test(caminos[0].servicio) && !caminos.conValhalla) {
        return rutaValhalla(evitar, a, b).then(revisarCaminos).then(function (v) {
          var todos = caminos.concat(v);
          todos.conValhalla = true;
          return todos;
        }, function () { caminos.conValhalla = true; return caminos; }).then(function (todos) {
          var ok = todos.filter(function (c) { return !c.avisos.some(function (x) { return x.zonas && x.zonas.length; }); });
          return ok.length || n >= MAX_VUELTAS ? todos : seguir(todos);
        });
      }
      if (limpios.length || n >= MAX_VUELTAS) return caminos;
      return seguir(caminos);
    }, function (e) {
      if (anteriores) return anteriores;   // no hay otros: se muestran los anteriores con el aviso
      throw e;
    });
    function seguir(caminos) {
      var nuevas = 0;
      caminos.forEach(function (c) {
        c.avisos.forEach(function (x) {
          if (!x.zonas) return;
          x.zonas.forEach(function (z, k) {
            var cl = x.zonasClaves[k];
            if (claves[cl]) return;
            claves[cl] = true; evitar = evitar.concat([z]); nuevas++;
            if (cl.indexOf('zona#') !== 0) lugares[x.clave] = true;
          });
        });
      });
      if (!nuevas) return caminos;
      if (salida) salida.innerHTML = '<p class="ruta-cargando">Los caminos pasaban por ' + nuevas +
        (nuevas === 1 ? ' lugar' : ' lugares') + ' donde no pasás. Buscando otros que los esquiven...</p>';
      return vuelta(n + 1, evitar, claves, caminos);
    }
  }
  var lugares = {};   // lugares (no zonas de ordenanza) que se pidió esquivar
  return vuelta(1, inicio.zonas, inicio.claves, null).then(function (caminos) { return salirDeLosBarrios(caminos, 0); });
}

// v86: debajo de "Pasa por N lugares donde NO pasás": por qué (horario o permiso municipal) o el consejo de siempre
function explicarRojos(avisos) {
  var rojos = avisos.filter(function (x) { return x.rojo; });
  function todos(campo) {
    return rojos.length && rojos.every(function (x) { return x.capa && x.capa.feature && x.capa.feature.properties[campo]; });
  }
  if (rojos.length && rojos.every(function (x) { return x.feriado; })) return 'Es por el feriado: abajo te digo a qué hora salir para pasar.';
  if (todos('horario')) return 'Tiene horario para camiones (mirá abajo): esperá o buscá otro camino.';
  if (todos('permiso')) return 'Ahí se entra solo con permiso de la Municipalidad para cargar o descargar.';
  return 'No encontré otro camino. Probá salir o llegar por otro lado.';
}

// El camino de un viaje largo se dibuja apenas llega (en 1 o 2 segundos) mientras se revisa que el camión pase:
// el chofer ve enseguida por dónde va (pedido del chofer, 20/11/2026: "tarda mucho en cargar la ruta").
function mostrarBorrador(c, salida, nCalculo) {
  if (!salida || !salida.nodeType) return;   // partes de "Pasar por" o pedazos internos: no se dibujan
  // un cálculo viejo, navegando o recalculando (el mapa no se mueve en pleno manejo): no se dibuja
  if (nCalculo !== ruta.numeroCalculo || nav.activo || ruta.alTerminarCalculo) return;
  ponerDatos('ruta', [{ type: 'Feature', properties: { t: 'p' },
                        geometry: { type: 'LineString', coordinates: c.puntos.map(function (q) { return [q[1], q[0]]; }) } }]);
  var lim = L.latLngBounds(c.puntos);
  if (window.innerWidth <= 600) mapa.fitBounds(lim, { paddingTopLeft: [20, 30], paddingBottomRight: [20, (panelRuta.offsetHeight || 0) + 20] });
  else mapa.fitBounds(lim, { paddingTopLeft: [(panelRuta.offsetWidth || 0) + 30, 30], paddingBottomRight: [30, 30] });
  salida.innerHTML = '<p class="ruta-resumen"><b>' + esc(duracion(c.segundos)) + '</b> ' + esc(numero(c.km, 1)) + ' km</p>' +
                     '<p class="ruta-cargando">Revisando que tu camión pase por todo el camino... (unos segundos)</p>';
}
function calcularViajeLargo(desde, hasta, salida, nCalc) {
  salida.innerHTML = '<p class="ruta-cargando">Viaje largo: buscando el recorrido...</p>';
  // (no "numero": así se llama la función que escribe los números). v124: el número del cálculo viene de calcularRuta
  // (leerlo acá, después de bajar las zonas, podía tomar el de un cálculo más nuevo y dibujar un borrador viejo)
  var nCalculo = nCalc != null ? nCalc : ruta.numeroCalculo;
  var evitarBase = ruta.evitarCapital ? [ANILLO_CAPITAL] : [];
  return pedirCaminos(desde, hasta, evitarBase, false).then(function (caminos) {
    if (evitarBase.length && caminos[0].km > 0) caminos[0].sinCapital = true;
    return caminos;
  }, function (e) {
    if (!evitarBase.length) throw e;
    console.warn('Sin la Capital no hubo camino:', e.message);
    return pedirCaminos(desde, hasta, [], false);
  }).then(function (caminos) {
    var base = caminos[0];
    mostrarBorrador(base, salida, nCalculo);
    // v107: otras opciones (A, B, C) mientras se arma la principal
    // (v124: solo para el viaje que se muestra; en las partes de "Pasar por" se calculaban y se tiraban: más lento y
    // gastaba pedidos del servicio de rutas)
    var otras = salida && salida.nodeType ? alternativasLargas(desde, hasta, evitarBase, base, caminos.slice(1)) : Promise.resolve([]);
    // distancia acumulada a lo largo del recorrido
    var acum = [0];
    for (var i = 1; i < base.puntos.length; i++) acum.push(acum[i - 1] + L.latLng(base.puntos[i - 1]).distanceTo(base.puntos[i]) / 1000);
    var total = acum[acum.length - 1];
    var corte = Math.min(TRAMO_CIUDAD_KM, total / 3);
    var i1 = acum.findIndex(function (d) { return d >= corte; });
    var i2 = acum.findIndex(function (d) { return d >= total - corte; });
    var p1 = conRumbo(base.puntos, i1), p2 = conRumbo(base.puntos, i2);   // v81: con el rumbo (no la mano contraria)
    // las zonas de todo el recorrido (para revisar el tramo del medio) se bajan mientras se piden la salida y la
    // llegada (antes, primero una cosa y después la otra)
    var cargas = Promise.all([cargarZonasEnRutas([base.puntos]), cargarCortesEn([base.puntos]), cargarPaisEnRutas([base.puntos])]);
    return Promise.all([calcularTramo(desde, p1, null, true), calcularTramo(p2, hasta, null, true), cargas]).then(function (r) {
      var salidaMejor = elegirOpciones(r[0])[0], llegadaMejor = elegirOpciones(r[1])[0];
      var medio = {
        puntos: base.puntos.slice(i1, i2 + 1),
        km: acum[i2] - acum[i1],
        pasos: base.pasos.filter(function (p) { return p.ini == null || (p.ini >= i1 && p.ini < i2); }),
        vueltas: 0
      };
      medio.pasos.forEach(function (p) { if (p.vuelta) medio.vueltas++; });
      medio.segundos = base.segundos * medio.km / total;
      medio.kmChicas = base.kmChicas == null ? null : 0;   // el medio es ruta
      var c = {
        servicio: salidaMejor.servicio === llegadaMejor.servicio ? salidaMejor.servicio
          : salidaMejor.servicio + ' y ' + llegadaMejor.servicio,
        puntos: salidaMejor.puntos.concat(medio.puntos, llegadaMejor.puntos),
        km: salidaMejor.km + medio.km + llegadaMejor.km,
        segundos: salidaMejor.segundos + medio.segundos + llegadaMejor.segundos,
        // sin el "llegaste" de la salida ni el "salí hacia..." de la llegada (son puntos de corte, no paradas)
        pasos: salidaMejor.pasos.slice(0, -1).concat(
          // las indicaciones de cada parte apuntan a su propio recorrido: se corren al recorrido completo
          medio.pasos.map(function (p) { return Object.assign({}, p, { ini: p.ini == null ? null : p.ini - i1 + salidaMejor.puntos.length }); }),
          llegadaMejor.pasos.slice(1).map(function (p) {
            return Object.assign({}, p, { ini: p.ini == null ? null : p.ini + salidaMejor.puntos.length + medio.puntos.length });
          })),
        vueltas: salidaMejor.vueltas + medio.vueltas + llegadaMejor.vueltas,
        kmChicas: salidaMejor.kmChicas == null || llegadaMejor.kmChicas == null ? null : salidaMejor.kmChicas + llegadaMejor.kmChicas,
        largo: true
      };
      c.avisos = revisarRuta(c.puntos, c.pasos);
      c.rojos = c.avisos.filter(function (x) { return x.rojo; }).length;
      c.esquivados = salidaMejor.esquivados + llegadaMejor.esquivados;
      var m0 = salidaMejor.puntos.length, m1 = m0 + medio.puntos.length;
      return arreglarMedio(c, m0, m1, salida && salida.nodeType ? null : salida).then(function (c2) {
        return quitarIdasYVueltas(c2, salida && salida.nodeType ? null : salida);
      }).then(function (c2) {
        c2.sinRevisar = zonasSinCargarEnRutas([c2.puntos]);
        return otras.then(function (alts) { return [c2].concat(alts); });
      });
    });
  });
}

// En un viaje largo el tramo del medio se pide sin esquivar nada (OpenRouteService no lo permite en más de
// 150 km). Si en el camino hay algo ROJO para el camión, se vuelve a pedir solo ese pedazo (30 km antes y
// 30 km después) esquivándolo, y se empalma. Hasta 3 pedazos.
// v72 (el chofer, MdP → norte del conurbano: "me hace ir por donde no paso por la altura"): el pedazo ya no se corta
// en el límite del tramo del medio (el corte había caído justo en General Paz y Libertador, al lado de los rojos, y
// ningún camino podía esquivarlos); se revisan los rojos de TODO el viaje; y si quedan, otra vuelta con 60 km de margen.
function arreglarMedio(c, m0, m1, salida, margen, vez) {
  margen = margen || 30; vez = vez || 1;
  var rojos = c.avisos.filter(function (x) { return x.rojo && x.zonas && x.zonas.length && x.orden != null; });
  if (!rojos.length) return Promise.resolve(c);
  var acum = [0];
  for (var i = 1; i < c.puntos.length; i++) acum.push(acum[i - 1] + L.latLng(c.puntos[i - 1]).distanceTo(c.puntos[i]) / 1000);
  // juntar los rojos que están a menos de 60 km uno del otro
  rojos.sort(function (a, b) { return a.orden - b.orden; });
  var grupos2 = [];
  rojos.forEach(function (x) {
    var g = grupos2[grupos2.length - 1];
    if (g && acum[x.orden] - acum[g.fin] < Math.max(60, 2 * margen + 5) && acum[x.orden] - acum[g.ini] < 90) g.fin = x.orden; else grupos2.push({ ini: x.orden, fin: x.orden });
  });
  grupos2 = grupos2.slice(0, 3);
  function indiceEn(km) { var j = acum.findIndex(function (d) { return d >= km; }); return j < 0 ? acum.length - 1 : j; }
  // del último al primero: así los índices de los anteriores no cambian al empalmar
  var cadena = Promise.resolve(c);
  grupos2.reverse().forEach(function (g) {
    cadena = cadena.then(function (actual) {
      var total = acum[acum.length - 1];
      var iA = indiceEn(Math.max(0, acum[g.ini] - margen)), iB = indiceEn(Math.min(total, acum[g.fin] + margen));
      if (acum[iB] - acum[iA] > 140) {   // muy largo para pedirlo esquivando: se achica alrededor de los rojos
        iA = indiceEn(Math.max(0, acum[g.ini] - 20)); iB = indiceEn(Math.min(total, acum[g.fin] + 20));
      }
      if (iB - iA < 2 || acum[iB] - acum[iA] > 140 || iB >= actual.puntos.length) return actual;
      if (salida) salida.innerHTML = '<p class="ruta-cargando">Viaje largo: en el camino hay lugares donde no pasás. ' +
        'Buscando cómo esquivarlos...</p>';
      return calcularTramo(conRumbo(actual.puntos, iA), conRumbo(actual.puntos, iB), null, false).then(function (caminos) {
        var nuevo = elegirOpciones(caminos)[0];
        var antes = actual.avisos.filter(function (x) { return x.rojo && x.orden >= iA && x.orden <= iB; }).length;
        if (!nuevo || nuevo.rojos >= antes) return actual;   // no mejoró: queda como estaba (con el aviso)
        return empalmar(actual, iA, iB, nuevo, acum[iB] - acum[iA]);
      }, function () { return actual; });
    });
  });
  return cadena.then(function (final) {
    if (final !== c) {
      final.avisos = revisarRuta(final.puntos, final.pasos);
      final.rojos = final.avisos.filter(function (x) { return x.rojo; }).length;
    }
    // ¿quedaron rojos? otra vuelta, con más margen (más lugar para dar la vuelta)
    if (vez < 2 && final.avisos.some(function (x) { return x.rojo && x.zonas && x.zonas.length; })) {
      return arreglarMedio(final, 0, final.puntos.length, salida, 60, vez + 1);
    }
    return final;
  });
}

// --- v81: el camino no sale de la ruta para volver a entrar más adelante ---
// Pedido del chofer (21/11/2026): "no quiero que me saque de la ruta y después me vuelva a hacer volver por la misma ruta".
// Causa encontrada: los viajes largos se arman en pedazos (salida, medio, llegada, pedazos que esquivan rojos) y en cada
// unión el servicio podía arrancar en la mano contraria de una autovía o volver para atrás hasta un cruce (MdP → Rosario:
// salía de la Ruta 2 hacia La Plata 7 km para atrás; MdP → CABA: bajada 34 de la autopista a La Plata, vuelta en U y otra
// vez 5 km por la autopista). Arreglo: (1) en cada punto de unión se le dice al servicio hacia dónde va el camión;
// (2) al final se buscan las "idas y vueltas" (el camino se va y vuelve cerca de donde estaba) y ese pedazo se pide de
// nuevo entero; se queda el nuevo solo si es más corto, no pasa por más rojos y ya no tiene la ida y vuelta.
function rumboPuntos(p, q) {   // p, q = [lat, lng]
  var r = Math.PI / 180, y = Math.sin((q[1] - p[1]) * r) * Math.cos(q[0] * r);
  var x = Math.cos(p[0] * r) * Math.sin(q[0] * r) - Math.sin(p[0] * r) * Math.cos(q[0] * r) * Math.cos((q[1] - p[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
// El punto k del recorrido, con el rumbo del camión ahí (mirando ~40 m antes y después)
function conRumbo(puntos, k) {
  var ll = L.latLng(puntos[k]), a = k, b = k;
  while (a > 0 && ll.distanceTo(puntos[a]) < 40) a--;
  while (b < puntos.length - 1 && ll.distanceTo(puntos[b]) < 40) b++;
  if (a !== b) ll.rumbo = Math.round(rumboPuntos(puntos[a], puntos[b]));
  return ll;
}
// Idas y vueltas: el camino recorre más de 1 km y vuelve a pasar a menos de 120 m de donde ya pasó (sale y vuelve por la
// misma ruta, o da la vuelta en U). Un cruce en V (Ruta 2 → 215 → 6) no cuenta: no vuelve a pasar por el mismo lugar.
// No se miran los primeros ni los últimos 3 km (al salir o llegar a veces hay que dar la vuelta).
function idasYVueltas(puntos) {
  var n = puntos.length, acum = [0], res = [];
  function d(i, j) {
    var dy = (puntos[j][0] - puntos[i][0]) * 110540, dx = (puntos[j][1] - puntos[i][1]) * 111320 * Math.cos(puntos[i][0] * Math.PI / 180);
    return Math.sqrt(dx * dx + dy * dy);
  }
  for (var i = 1; i < n; i++) acum.push(acum[i - 1] + d(i - 1, i));
  var total = acum[n - 1], k = 0;
  while (k < n) {
    if (acum[k] < 3000) { k++; continue; }
    if (acum[k] > total - 3000) break;
    var mejor = null;
    for (var j = k + 2; j < n && acum[j] - acum[k] < 40000 && acum[j] < total - 3000; j++) {
      var camino = acum[j] - acum[k];
      if (camino < 1000) continue;
      var recto = d(k, j);
      if (recto < 120) mejor = { i: k, j: j, camino: camino, recto: recto };   // la vuelta más larga que empieza acá
      else {   // v125: está a `recto` metros: no puede volver a menos de 120 m sin recorrer (recto − 120) m más
        var hastaM = acum[j] + recto - 120;
        while (j + 1 < n && acum[j + 1] < hastaM) j++;
      }
    }
    if (mejor) { res.push(mejor); k = mejor.j + 1; } else k += 3;
  }
  return { lista: res, acum: acum };
}
function quitarIdasYVueltas(c, salida) {
  var iv = idasYVueltas(c.puntos);
  if (!iv.lista.length) return Promise.resolve(c);
  var acum = iv.acum;
  function indiceEn(m) { var j = acum.findIndex(function (x) { return x >= m; }); return j < 0 ? acum.length - 1 : j; }
  var ventanas = [];
  iv.lista.forEach(function (e) {
    var iA = indiceEn(Math.max(0, acum[e.i] - 3000)), iB = indiceEn(acum[e.j] + 3000);
    var ant = ventanas[ventanas.length - 1];
    if (ant && iA <= ant.iB) ant.iB = iB; else ventanas.push({ iA: iA, iB: iB });   // ventanas pegadas: una sola
  });
  ventanas = ventanas.filter(function (v) { return (acum[v.iB] - acum[v.iA]) / 1000 <= 120; }).slice(0, 3);
  if (salida) salida.innerHTML = '<p class="ruta-cargando">Viaje largo: enderezando el camino para que no salgas de la ruta...</p>';
  var cadena = Promise.resolve(c);
  ventanas.reverse().forEach(function (v) {   // del último al primero: los índices de los anteriores no cambian
    cadena = cadena.then(function (actual) {
      var kmViejo = (acum[v.iB] - acum[v.iA]) / 1000;
      return calcularTramo(conRumbo(actual.puntos, v.iA), conRumbo(actual.puntos, v.iB), null, false).then(function (caminos) {
        var nuevo = elegirOpciones(caminos)[0];
        var antes = (actual.avisos || []).filter(function (x) { return x.rojo && x.orden >= v.iA && x.orden <= v.iB; }).length;
        if (!nuevo || nuevo.rojos > antes || nuevo.km > kmViejo - 0.5) return actual;
        if (idasYVueltas(nuevo.puntos).lista.length) return actual;
        return empalmar(actual, v.iA, v.iB, nuevo, kmViejo);
      }, function () { return actual; });
    });
  });
  return cadena.then(function (final) {
    if (final === c) return c;
    final.avisos = revisarRuta(final.puntos, final.pasos);
    final.rojos = final.avisos.filter(function (x) { return x.rojo; }).length;
    return final.rojos > c.rojos ? c : final;   // nunca peor que antes
  });
}

// Reemplaza los puntos iA..iB del recorrido por otro camino (con sus indicaciones)
function empalmar(c, iA, iB, nuevo, kmViejo) {
  var delta = nuevo.puntos.length - (iB - iA + 1);
  var pasosViejos = c.pasos.filter(function (p) { return p.ini != null && p.ini >= iA && p.ini < iB; });
  var vueltasViejas = pasosViejos.filter(function (p) { return p.vuelta; }).length;
  // el "Salí hacia..." del pedazo nuevo no es una salida: es seguir viaje
  var pasos = c.pasos.filter(function (p) { return p.ini != null && p.ini < iA; })
    .concat(nuevo.pasos.slice(0, -1).map(function (p, k) {
      return Object.assign({}, p, { ini: p.ini == null ? null : p.ini + iA,
                                    texto: k === 0 ? String(p.texto).replace(/^Sal[ií] /, 'Seguí ') : p.texto });
    }))
    .concat(c.pasos.filter(function (p) { return p.ini == null || p.ini >= iB; })
      .map(function (p) { return p.ini == null ? p : Object.assign({}, p, { ini: p.ini + delta }); }));
  return Object.assign({}, c, {
    puntos: c.puntos.slice(0, iA).concat(nuevo.puntos, c.puntos.slice(iB + 1)),
    pasos: pasos,
    km: c.km - kmViejo + nuevo.km,
    segundos: c.segundos - c.segundos * kmViejo / c.km + nuevo.segundos,
    vueltas: c.vueltas - vueltasViejas + nuevo.vueltas,
    kmChicas: c.kmChicas == null || nuevo.kmChicas == null ? c.kmChicas : c.kmChicas + nuevo.kmChicas,
    esquivados: (c.esquivados || 0) + (nuevo.esquivados || 0),
    servicio: c.servicio.indexOf(nuevo.servicio) === -1 ? c.servicio + ' y ' + nuevo.servicio : c.servicio
  });
}

// --- Elegir el camino más fácil para un camión ---
// Puntaje en "minutos equivalentes" (más bajo = mejor):
//   minutos del servicio
//   + 12 por cada km por calles chicas (de barrio): 1 km por adentro "cuesta" como 12 minutos más de viaje
//   + 0,7 por cada vuelta (giro a la derecha o a la izquierda)
//   + 2 por cada km FUERA de la red de tránsito pesado, solo en las zonas que la tienen cargada
//   + 1000 por cada lugar rojo que no se pudo esquivar
//   + 6 por cada km de camino de tierra o ripio (v88)
// v124: + km (0,12 min por km): con casi el mismo tiempo gana el camino más corto (menos gasoil). Caso real: Mar del
// Plata → Tandil recomendaba 217 km en vez de 178 km por 1 minuto menos. No más que eso: un desvío de 4 km por la
// avenida de circunvalación que ahorra 1 minuto tiene que seguir ganándole a cortar por adentro.
var PUNTAJE = { kmCallesChicas: 12, vuelta: 0.7, kmFueraDeRed: 2, rojo: 1000, kmTierra: 6, km: 0.12 };
// Nombres de calles grandes (si el servicio dice que es una calle "común" y el nombre no tiene nada de esto,
// se la trata como calle de barrio)
var NOMBRE_DE_AVENIDA = /(^|[^a-záéíóúñ])(av(da)?\.?|avenida|ruta|r[pn] ?\d|autopista|autov[ií]a|acceso|camino|colectora|bulevar|boulevard|bv\.?|costanera|circunvalaci[oó]n|diagonal|paseo|ruta|variante|traza|puente|t[uú]nel|rotonda)([^a-záéíóúñ]|$)/i;

// Cuadraditos para prohibir las calles de barrio del medio del camino (no los primeros ni los últimos 600 m).
// Uno cada 100 m de calle, lejos de las puntas del tramo (ahí se cruza con la avenida, que no hay que tapar).
function cuadradosCallesChicas(c) {
  if (!c || !c.chicas || !c.chicas.length) return [];
  var acum = [0];
  for (var i = 1; i < c.puntos.length; i++) acum.push(acum[i - 1] + L.latLng(c.puntos[i - 1]).distanceTo(c.puntos[i]));
  var total = acum[acum.length - 1], res = [], metros = 0;
  c.chicas.forEach(function (r) {
    var ini = acum[r[0]], fin = acum[r[1]];
    // los primeros y los últimos 600 m no se tocan (para salir o llegar a veces no hay otra: un puerto, un depósito);
    // si la calle de barrio sigue más allá, ese pedazo sí (antes se perdonaba entera y la ruta podía ir km por adentro)
    var desde = Math.max(ini, 600), hasta = Math.min(fin, total - 600);
    if (hasta - desde < 60) return;
    metros += hasta - desde;
    for (var d = desde + 35; d <= hasta - 35; d += 100) {
      var j = r[0];
      while (j < r[1] && acum[j + 1] < d) j++;
      var t = (d - acum[j]) / ((acum[j + 1] - acum[j]) || 1);
      var p = L.latLng(c.puntos[j][0] + (c.puntos[j + 1][0] - c.puntos[j][0]) * t, c.puntos[j][1] + (c.puntos[j + 1][1] - c.puntos[j][1]) * t);
      res.push(cuadrado(p, 12));
    }
  });
  return metros >= 200 ? res.slice(0, 60) : [];
}

// ===== v107: OPCIONES A, B, C con nombre (pedido del chofer, 24/11/2026: "cuando busque un destino que me tire diferentes
// opciones, ruta A B C, más rápida, más común, más tranquila"). De todos los caminos que dieron los servicios (sin más
// lugares rojos que el mejor) quedan hasta 3 DISTINTOS (que no compartan más del 85% del recorrido):
//   A = el recomendado (mejor puntaje: tiempo + calles de barrio + vueltas + tierra + red de tránsito pesado)
//   y los que ganan: "Más rápida" (menos minutos), "Por rutas principales" / "Por avenidas" (más km por rutas, autopistas
//   y avenidas: la que usa todo el mundo), "Más tranquila" (menos vueltas, menos calles de barrio y de tierra), "Más corta".
// Cada opción dice por qué rutas va ("por RN 3 y RN 226") y cuánto tarda de más que la más rápida.
var CALLE_PRINCIPAL = /(^|[^a-záéíóúñ])(r[np]\s?\d|r\.[np]\.|ruta|au\s?\d|autopista|autov[ií]a|acceso|panamericana|circunvalaci[oó]n|riccheri|general paz|av(da)?\.?|avenida|costanera|bulevar|boulevard|bv\.?|diagonal|colectora)([^a-záéíóúñ]|$)/i;
function nombreRuta(r) { return ({ rn: 'RN ', rp: 'RP ', au: 'AU ', r: 'Ruta ' }[r.tipo]) + String(r.num).replace(/^0+(?=\d)/, ''); }
function medirPrincipales(c) {
  if (c.kmPrincipal != null && c._medidoCon === c.puntos) return;
  var pts = c.puntos, acum = [0];
  for (var i = 1; i < pts.length; i++) acum.push(acum[i - 1] + L.latLng(pts[i - 1]).distanceTo(pts[i]) / 1000);
  var pasos = (c.pasos || []).filter(function (p) { return p.ini != null; }).sort(function (a, b) { return a.ini - b.ini; });
  var porRuta = {}, kmPrincipal = 0, kmRutas = 0;
  pasos.forEach(function (p, k) {
    var desde = Math.min(p.ini, pts.length - 1), hasta = Math.min(k + 1 < pasos.length ? pasos[k + 1].ini : pts.length - 1, pts.length - 1);
    var d = acum[hasta] - acum[desde];
    if (!(d > 0)) return;
    var calle = p.calle || (typeof calleDeTexto === 'function' ? calleDeTexto(p.texto) : '') || '';
    var rs = rutasDeTexto(calle);
    if (!rs.length && p.cartel && p.cartel.rutas) p.cartel.rutas.forEach(function (x) { rs = rs.concat(rutasDeTexto(x)); });
    if (rs.length || CALLE_PRINCIPAL.test(calle)) kmPrincipal += d;
    if (rs.length) { kmRutas += d; var n = nombreRuta(rs[0]); porRuta[n] = (porRuta[n] || 0) + d; }
    else if (calle && /autopista|autov[ií]a|acceso|panamericana|circunvalaci|riccheri|general paz/i.test(calle)) {
      porRuta[calle] = (porRuta[calle] || 0) + d;
    }
  });
  var total = acum[acum.length - 1] || c.km || 1;
  c.kmPrincipal = kmPrincipal;
  c.kmRutas = kmRutas;
  // las rutas que más usa (las que hacen al menos el 8% del viaje), en el orden en que se recorren
  var orden = {};
  pasos.forEach(function (p, k) {
    var calle = p.calle || '', rs = rutasDeTexto(calle);
    var n = rs.length ? nombreRuta(rs[0]) : calle;
    if (porRuta[n] && orden[n] == null) orden[n] = k;
  });
  c.rutasUsadas = Object.keys(porRuta).filter(function (n) { return porRuta[n] >= Math.max(1, total * 0.08); })
    .sort(function (a, b) { return porRuta[b] - porRuta[a]; }).slice(0, 3)
    .sort(function (a, b) { return orden[a] - orden[b]; });
  c._medidoCon = c.puntos;
}
// Grilla de ~100 m por donde pasa un camino (para saber si dos caminos son casi el mismo)
function grillaCamino(c) {
  if (c._grilla && c._grillaDe === c.puntos) return c._grilla;
  var g = {}, pts = c.puntos;
  function marcar(lat, lng) { g[Math.round(lat * 1000) + ',' + Math.round(lng * 1000)] = 1; }
  for (var i = 0; i < pts.length; i++) {
    marcar(pts[i][0], pts[i][1]);
    if (i) {   // tramos largos (rutas rectas): se marcan puntos intermedios cada ~50 m
      var dLat = pts[i][0] - pts[i - 1][0], dLng = pts[i][1] - pts[i - 1][1];
      var n = Math.floor(Math.max(Math.abs(dLat), Math.abs(dLng)) / 0.0005);
      for (var k = 1; k < n; k++) marcar(pts[i - 1][0] + dLat * k / n, pts[i - 1][1] + dLng * k / n);
    }
  }
  c._grilla = g; c._grillaDe = pts;
  return g;
}
function cercaDeGrilla(g, lat, lng) {
  var a = Math.round(lat * 1000), b = Math.round(lng * 1000);
  for (var x = -1; x <= 1; x++) for (var y = -1; y <= 1; y++) if (g[(a + x) + ',' + (b + y)]) return true;
  return false;
}
// Qué parte del camino c (0 a 1) va por donde va el camino d
function parecido(c, d) {
  var g = grillaCamino(d), pts = c.puntos, si = 0, total = 0, acum = 0;
  for (var i = 1; i < pts.length; i++) {
    acum += L.latLng(pts[i - 1]).distanceTo(pts[i]);
    if (acum < 150 && i < pts.length - 1) continue;
    acum = 0; total++;
    if (cercaDeGrilla(g, pts[i][0], pts[i][1])) si++;
  }
  return total ? si / total : 1;
}
function tranquilidad(c) {   // menos es más tranquilo
  return c.vueltas + 6 * (c.kmChicas || 0) + 6 * (c.kmTierra || 0) + 0.3 * Math.max(0, c.km - (c.kmPrincipal || 0));
}
function elegirOpciones(caminos) {
  caminos.forEach(function (c) {
    var red = medirRed(c.puntos);
    c.kmEnRed = red.enRed; c.kmZonaConRed = red.zonaConRed;
    c.kmTierra = tramosDeTierra(c.puntos).reduce(function (s, x) { return s + x.m; }, 0) / 1000;
    c.puntaje = c.segundos / 60 + PUNTAJE.km * (c.km || 0) + PUNTAJE.kmCallesChicas * (c.kmChicas || 0) + PUNTAJE.vuelta * c.vueltas + PUNTAJE.kmTierra * c.kmTierra +
                PUNTAJE.kmFueraDeRed * Math.max(0, red.zonaConRed - red.enRed) + PUNTAJE.rojo * c.rojos;
    medirPrincipales(c);
    c.etiquetas = []; c.etiqueta = ''; c.letra = ''; c.recomendada = false;
  });
  var minRojos = Math.min.apply(null, caminos.map(function (c) { return c.rojos || 0; }));
  var buenos = caminos.filter(function (c) { return (c.rojos || 0) <= minRojos; }).sort(function (a, b) { return a.puntaje - b.puntaje; });
  var distintos = [];
  buenos.forEach(function (c) {
    if (!distintos.some(function (d) { return parecido(c, d) > 0.85 && parecido(d, c) > 0.85; })) distintos.push(c);
  });
  // una opción que tarda muchísimo más que la más rápida no sirve (más de 35% y más de 20 minutos)
  var masRapido = Math.min.apply(null, distintos.map(function (c) { return c.segundos; }));
  distintos = distintos.filter(function (c, i) { return i === 0 || c.segundos <= Math.max(masRapido * 1.35, masRapido + 1200); });
  var rec = distintos[0];
  function mejor(f) { return distintos.slice().sort(function (a, b) { return f(a) - f(b) || a.puntaje - b.puntaje; })[0]; }
  var opciones = [rec];
  function poner(c, nombre) {
    if (!c) return;
    if (opciones.indexOf(c) < 0) { if (opciones.length >= 3) return; opciones.push(c); }
    c.etiquetas.push(nombre);
  }
  var largo = rec.km > 60;
  poner(mejor(function (c) { return c.segundos; }), 'Más rápida');
  poner(mejor(function (c) { return -(c.kmPrincipal / (c.km || 1)); }), largo ? 'Por rutas principales' : 'Por avenidas');
  // "Más tranquila" solo si de verdad lo es (bastantes menos vueltas o calles chicas que la recomendada)
  var tranq = mejor(tranquilidad);
  if (tranq === rec || tranquilidad(rec) - tranquilidad(tranq) >= Math.max(1.5, 0.2 * tranquilidad(rec))) poner(tranq, 'Más tranquila');
  var corta = mejor(function (c) { return c.km; });
  if (opciones.indexOf(corta) >= 0 || opciones.length < 3) poner(corta, 'Más corta');
  distintos.forEach(function (c) { if (opciones.length < 3 && opciones.indexOf(c) < 0) opciones.push(c); });
  rec.recomendada = true;
  opciones.forEach(function (c, i) {
    if (!c.etiquetas.length) c.etiquetas.push(c === rec ? 'Recomendada' : 'Otra opción');
    if (c.etiquetas.length > 2) c.etiquetas = ['Recomendada', c.etiquetas[0]];   // gana en todo: no hace falta la lista entera
    c.letra = 'ABC'.charAt(i);
    c.etiqueta = c.etiquetas.join(' · ');
  });
  return opciones;
}
// Dónde va la letra de cada opción en el mapa: en el medio de la parte que es SOLO suya
function puntoDeLetra(o, opciones) {
  var otras = opciones.filter(function (x) { return x !== o; }).map(grillaCamino), pts = o.puntos, propios = [];
  var paso = Math.max(1, Math.floor(pts.length / 200));
  for (var i = 0; i < pts.length; i += paso) {
    if (!otras.some(function (g) { return cercaDeGrilla(g, pts[i][0], pts[i][1]); })) propios.push(pts[i]);
  }
  var p = propios.length ? propios[Math.floor(propios.length / 2)] : pts[Math.floor(pts.length / 2)];
  return [p[1], p[0]];
}
function ponerLetrasRuta(opciones, indice) {
  if (!opciones || opciones.length < 2) { ponerDatos('ruta-letras', []); return; }
  ponerDatos('ruta-letras', opciones.map(function (o, i) {
    return { type: 'Feature', geometry: { type: 'Point', coordinates: puntoDeLetra(o, opciones) },
             properties: { letra: o.letra || 'ABC'.charAt(i), i: i, el: i === indice ? 1 : 0 } };
  }));
}
// "+12 min · 8 km más" comparado con la más rápida
function diferenciaOpcion(o, opciones) {
  var rapida = opciones.slice().sort(function (a, b) { return a.segundos - b.segundos; })[0];
  var dm = Math.round((o.segundos - rapida.segundos) / 60), dk = o.km - rapida.km, partes = [];
  if (dm >= 1) partes.push('+' + (dm >= 60 ? duracion(dm * 60) : dm + ' min'));
  if (Math.abs(dk) >= 1) partes.push(numero(Math.abs(dk), 0) + ' km ' + (dk > 0 ? 'más' : 'menos'));
  else if (Math.abs(dk) >= 0.2) partes.push(numero(Math.abs(dk), 1) + ' km ' + (dk > 0 ? 'más' : 'menos'));
  return partes.join(' · ');
}
function htmlOpcionesRuta(opciones, indice) {
  var html = '<div class="ruta-opciones ruta-opciones-abc">';
  opciones.forEach(function (o, i) {
    var por = o.rutasUsadas && o.rutasUsadas.length ? 'por ' + o.rutasUsadas.join(', ').replace(/, ([^,]*)$/, ' y $1') : '';
    var dif = diferenciaOpcion(o, opciones);
    html += '<button type="button" data-opcion="' + i + '" class="ruta-opcion' + (i === indice ? ' elegida' : '') + '">' +
            '<span class="ro-letra">' + esc(o.letra || 'ABC'.charAt(i)) + '</span>' +
            '<span class="ro-texto"><b>' + esc(o.etiqueta) + '</b>' +
            '<span class="ro-datos">' + duracion(o.segundos) + ' · ' + numero(o.km, o.km < 20 ? 1 : 0) + ' km' +
            (o.rojos ? ' · <em>⛔ ' + o.rojos + '</em>' : '') + '</span>' +
            (por || dif ? '<small>' + esc([por, dif].filter(Boolean).join(' · ')) + '</small>' : '') + '</span></button>';
  });
  return html + '</div>';
}
// Viajes largos: otros caminos (la base se arma con uno solo). Si el servicio ya trajo alternativas se usan; si no, se
// piden a TomTom (o a Valhalla). Cada una se revisa entera y se esquivan sus rojos (arreglarMedio), como la principal.
function alternativasLargas(desde, hasta, evitar, base, extras) {
  var pedido;
  if (extras && extras.length) pedido = Promise.resolve(extras);
  else if (claveTomTom() && !(ruta.tomtomHasta && Date.now() < ruta.tomtomHasta)) pedido = rutaTomTom(evitar, desde, hasta, true);
  else pedido = rutaValhalla(evitar, desde, hasta);
  return pedido.then(function (cs) {
    var otras = [];
    cs.forEach(function (c) {
      if (parecido(c, base) > 0.85 && parecido(base, c) > 0.85) return;
      if (otras.some(function (o) { return parecido(c, o) > 0.85 && parecido(o, c) > 0.85; })) return;
      if (c.km > base.km * 1.35) return;   // una vuelta enorme no sirve como opción
      otras.push(c);
    });
    return Promise.all(otras.slice(0, 2).map(function (c) {
      var l = [c.puntos];
      return Promise.all([cargarZonasEnRutas(l), cargarCortesEn(l), cargarPaisEnRutas(l)]).then(function () {
        c.avisos = revisarRuta(c.puntos, c.pasos);
        c.rojos = c.avisos.filter(function (x) { return x.rojo; }).length;
        c.esquivados = 0; c.largo = true;
        return arreglarMedio(c, 0, c.puntos.length, null);
      }).then(function (c2) { return quitarIdasYVueltas(c2, null); }).then(function (c2) {
        c2.sinRevisar = zonasSinCargarEnRutas([c2.puntos]);
        return c2;
      }).catch(function (e) { console.warn('Alternativa descartada:', e); return null; });
    }));
  }).then(function (lista) { return lista.filter(Boolean); }, function (e) { console.warn('Sin alternativas:', e); return []; });
}
// Letra de la opción en el mapa (círculo azul si es la elegida, gris si no)
function dibujarLetraRuta(letra, elegida) {
  var k = 2, t = 34 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d');
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 4 * k; x.shadowOffsetY = k;
  x.beginPath(); x.arc(t / 2, t / 2, 14 * k, 0, 2 * Math.PI); x.fillStyle = '#ffffff'; x.fill();
  x.shadowColor = 'transparent';
  x.beginPath(); x.arc(t / 2, t / 2, 12 * k, 0, 2 * Math.PI); x.fillStyle = elegida ? '#1565c0' : '#5b6470'; x.fill();
  x.fillStyle = '#ffffff'; x.font = 'bold ' + (16 * k) + 'px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(letra, t / 2, t / 2 + k);
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}

// Cuántos km de un camino van por la red de tránsito pesado, y cuántos km pasan por zonas que la tienen
function medirRed(puntos) {
  var r = { enRed: 0, zonaConRed: 0 };
  if (!redPesada.grilla) return r;
  for (var i = 1; i < puntos.length; i++) {
    var a = puntos[i - 1], b = puntos[i];
    var km = L.latLng(a).distanceTo(b) / 1000;
    var medio = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!redPesada.zonas.some(function (z) { return z.contains(medio); })) continue;
    r.zonaConRed += km;
    if (redPesada.cerca(medio, 15)) r.enRed += km;
  }
  return r;
}

function cuadrado(latlng, metrosLado) {
  // Cuadradito (en grados) alrededor de un punto, para pedirle al servicio que no pase por ahí
  var dy = metrosLado / 110540, dx = metrosLado / (111320 * Math.cos(latlng.lat * Math.PI / 180));
  var a = latlng.lng, b = latlng.lat;
  return [[a - dx, b - dy], [a + dx, b - dy], [a + dx, b + dy], [a - dx, b + dy], [a - dx, b - dy]];
}

function conTiempoLimite(url, opciones, segundos) {
  var control = window.AbortController ? new AbortController() : null;
  if (control) { opciones.signal = control.signal; setTimeout(function () { control.abort(); }, segundos * 1000); }
  return fetch(url, opciones);
}

// --- v88: caminos de tierra / ripio ---
// Cada servicio dice qué pedazos de SU camino no están asfaltados (OpenRouteService: la superficie; Valhalla: "rough";
// TomTom: la sección "unpaved"). Se anotan por posición (pedacitos de ≤ 50 m en una grilla de ~100 m), no por número de
// punto: así siguen valiendo después de empalmar pedazos de un viaje largo o de volver a la ruta navegando.
var tierra = { grilla: {}, gruesa: new Map(), vistos: {}, hay: false };   // gruesa: casilleros de ~1 km con tierra en él o al lado
function anotarTierra(puntos, rangos) {   // puntos [[lat, lng]...]; rangos [[desde, hasta], ...] (índices de puntos)
  (rangos || []).forEach(function (r) {
    for (var i = Math.max(1, r[0] + 1); i <= Math.min(r[1], puntos.length - 1); i++) {
      var a = puntos[i - 1], b = puntos[i], m = L.latLng(a).distanceTo(b);
      var n = Math.max(1, Math.ceil(m / 50));
      for (var k = 0; k < n; k++) {
        var p = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n];
        var q = [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n];
        var id = Math.round(p[0] * 1e5) + ',' + Math.round(p[1] * 1e5) + ',' + Math.round(q[0] * 1e5) + ',' + Math.round(q[1] * 1e5);
        if (tierra.vistos[id]) continue;
        tierra.vistos[id] = 1;
        var celda = Math.floor((p[0] + q[0]) / 2 * 1000) + ',' + Math.floor((p[1] + q[1]) / 2 * 1000);
        (tierra.grilla[celda] = tierra.grilla[celda] || []).push([p[0], p[1], q[0], q[1]]);
        var gy = Math.floor((p[0] + q[0]) * 50), gx = Math.floor((p[1] + q[1]) * 50);
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) tierra.gruesa.set((gy + dy) * 100000 + gx + dx, 1);
        tierra.hay = true;
      }
    }
  });
}
// ¿Hay un pedazo de tierra a menos de 12 m del punto?
function esTierra(lat, lng) {
  var cy = Math.floor(lat * 1000), cx = Math.floor(lng * 1000), kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
    var lista = tierra.grilla[(cy + dy) + ',' + (cx + dx)];
    if (!lista) continue;
    for (var j = 0; j < lista.length; j++) {
      var s = lista[j];
      var ax = (s[1] - lng) * kx, ay = (s[0] - lat) * ky, bx = (s[3] - lng) * kx, by = (s[2] - lat) * ky;
      var vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      var t = L2 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / L2)) : 0;
      if (Math.hypot(ax + t * vx, ay + t * vy) < 12) return true;
    }
  }
  return false;
}
// Tramos del camino que van por tierra: [{ i0, i1, m }] (índices de puntos y metros); huecos < 60 m se unen
function tramosDeTierra(puntos) {
  var res = [];
  if (!tierra.hay || !puntos || puntos.length < 2) return res;
  var actual = null, hueco = 0;
  function cercaGruesa(ll) {   // ¿hay tierra anotada en el casillero de ~1 km de este punto o en los vecinos?
    return tierra.gruesa.has(Math.floor(ll[0] * 100) * 100000 + Math.floor(ll[1] * 100));
  }
  for (var i = 1; i < puntos.length; i++) {
    var a = puntos[i - 1], b = puntos[i], m = L.latLng(a).distanceTo(b), n = Math.max(1, Math.ceil(m / 25)), paso = m / n;
    // v88: tramos sin tierra anotada cerca (mirando cada 800 m) se saltean enteros (un viaje de 1.200 km pasaba de ~50 ms a pocos ms)
    var lejos = true;
    for (var g = 0, ng = Math.ceil(m / 800); g <= ng && lejos; g++) {
      lejos = !cercaGruesa([a[0] + (b[0] - a[0]) * g / ng, a[1] + (b[1] - a[1]) * g / ng]);
    }
    if (lejos) {
      if (actual) { hueco += m; if (hueco >= 60) { actual = null; hueco = 0; } }
      continue;
    }
    for (var k = 0; k < n; k++) {
      var t = (k + 0.5) / n;
      if (esTierra(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) {
        if (!actual) { actual = { i0: i - 1, i1: i, m: 0 }; res.push(actual); }
        actual.m += paso + hueco; actual.i1 = i; hueco = 0;
      } else if (actual) {
        hueco += paso;
        if (hueco >= 60) { actual = null; hueco = 0; }
      }
    }
  }
  return res.filter(function (x) { return x.m >= 100; });
}
// Superficies de OpenRouteService que no son asfalto / cemento / adoquín
var ORS_TIERRA = { 2: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1, 15: 1, 16: 1, 17: 1 };

function rutaORS(clave, evitar, sinAlternativas, a, b) {
  a = a || ruta.desde.latlng; b = b || ruta.hasta.latlng;
  var cuerpo = {
    coordinates: [[a.lng, a.lat], [b.lng, b.lat]],
    language: 'es', units: 'km', instructions: true, extra_info: ['waytype', 'surface'],
    options: { vehicle_type: 'hgv', profile_params: { restrictions: {
      height: camion.altura, weight: camion.peso, length: camion.largo, width: CAMION_ANCHO } } }
  };
  if (!sinAlternativas) cuerpo.alternative_routes = { target_count: 3, weight_factor: 1.6, share_factor: 0.6 };
  // v81: hacia dónde va el camión en la salida / llegada (puntos de unión de un viaje largo, recálculos)
  if (a.rumbo != null || b.rumbo != null) {
    cuerpo.bearings = [a.rumbo != null ? [a.rumbo, 45] : [0, 180], b.rumbo != null ? [b.rumbo, 45] : [0, 180]];
  }
  if (ruta.sinPeajes) cuerpo.options.avoid_features = ['tollways'];
  if (evitar && evitar.length) {
    cuerpo.options.avoid_polygons = { type: 'MultiPolygon', coordinates: evitar.map(function (anillo) { return [anillo]; }) };
  }
  return conTiempoLimite('https://api.openrouteservice.org/v2/directions/driving-hgv/geojson', {
    method: 'POST',
    headers: { 'Authorization': clave, 'Content-Type': 'application/json', 'Accept': 'application/geo+json' },
    body: JSON.stringify(cuerpo)
  }, 18).then(function (r) {
    // los caminos alternativos tienen límites (por ejemplo, rutas muy largas): se pide uno solo
    if (!r.ok && !sinAlternativas && r.status !== 401 && r.status !== 403 && r.status !== 429) return rutaORS(clave, evitar, true, a, b);
    if (!r.ok) throw new Error('OpenRouteService ' + r.status);
    return r.json().then(function (d) {
      return d.features.map(function (f) {
        var pasos = [], vueltas = 0, sinAvenida = [];
        (f.properties.segments || []).forEach(function (s) {
          (s.steps || []).forEach(function (p) {
            if (p.way_points && p.name && p.name !== '-' && !NOMBRE_DE_AVENIDA.test(p.name)) sinAvenida.push(p.way_points);
            // OpenRouteService a veces dice "Camina hacia..." aunque sea en camión
            var esVuelta = p.type >= 0 && p.type <= 3;   // izquierda, derecha, cerrada a la izq./der.
            pasos.push({ texto: aCastellano(String(p.instruction).replace(/^Camin[ae] /, 'Salí ')), km: p.distance,
                         ini: p.way_points ? p.way_points[0] : null, vuelta: esVuelta,
                         calle: p.name && p.name !== '-' ? p.name : null });
            if (esVuelta) vueltas++;
          });
        });
        var c = f.geometry.coordinates, kmChicas = 0, chicas = [];
        var tipos = f.properties.extras && f.properties.extras.waytype;
        function sumar(d, h) {
          chicas.push([d, h]);
          for (var i = d + 1; i <= h; i++) kmChicas += L.latLng(c[i - 1][1], c[i - 1][0]).distanceTo([c[i][1], c[i][0]]) / 1000;
        }
        if (tipos) tipos.values.forEach(function (v) {   // [desde, hasta, tipo]; tipo 3 = "Street" (calle de barrio)
          if (v[2] === 3) return sumar(v[0], v[1]);
          // tipo 2 = "Road": avenidas, pero también calles comunes cargadas como "terciarias" (ej. Alem en Playa Grande,
          // Mar del Plata: la ruta dejaba Juan B. Justo para cortar por ahí). Si el nombre no dice avenida / ruta /
          // bulevar..., cuenta como calle de barrio.
          if (v[2] !== 2) return;
          sinAvenida.forEach(function (w) {
            var d = Math.max(v[0], w[0]), h = Math.min(v[1], w[1]);
            if (h > d) sumar(d, h);
          });
        });
        var sup = f.properties.extras && f.properties.extras.surface;
        var puntosC = c.map(function (p) { return [p[1], p[0]]; });
        if (sup) anotarTierra(puntosC, sup.values.filter(function (v) { return ORS_TIERRA[v[2]]; }));
        if (tipos) anotarTierra(puntosC, tipos.values.filter(function (v) { return v[2] === 5; }));   // 5 = huella / camino rural
        return {
          servicio: 'OpenRouteService',
          puntos: puntosC,
          km: f.properties.summary.distance, segundos: f.properties.summary.duration,
          pasos: pasos, vueltas: vueltas, kmChicas: kmChicas, chicas: tipos ? chicas : null
        };
      });
    });
  });
}

function rutaValhalla(evitar, a, b) {
  a = a || ruta.desde.latlng; b = b || ruta.hasta.latlng;
  var cuerpo = {
    locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }],
    costing: 'truck',
    costing_options: { truck: { height: camion.altura, weight: camion.peso, length: camion.largo, width: CAMION_ANCHO,
                                use_living_streets: 0, use_highways: 1, use_tolls: ruta.sinPeajes ? 0 : 0.5 } },
    alternates: 2,
    units: 'kilometers',
    directions_options: { language: 'es-ES', units: 'kilometers' }
  };
  // Valhalla acepta muy pocos polígonos (100 vértices en total): se le pasa el centro de cada
  // cuadradito como "lugar a evitar" (acepta hasta 50)
  if (evitar && evitar.length) {
    var grandes = evitar.filter(esZonaGrande);
    var chicos = evitar.filter(function (a) { return !esZonaGrande(a); });
    var vertices = 0;
    cuerpo.exclude_polygons = grandes.filter(function (a) { vertices += a.length; return vertices <= 100; });
    if (!cuerpo.exclude_polygons.length) delete cuerpo.exclude_polygons;
    // v72: sin repetir (varios cuadraditos del mismo lugar, a menos de 40 m, son uno solo): antes se mandaban
    // muchos casi iguales, se pasaba de 50 y se perdían los primeros (y el camino volvía a pasar por ahí)
    var lugaresEvitar = [];
    chicos.slice().reverse().forEach(function (anillo) {   // los más nuevos primero
      var p = L.latLng((anillo[0][1] + anillo[2][1]) / 2, (anillo[0][0] + anillo[2][0]) / 2);
      if (lugaresEvitar.length < 50 && !lugaresEvitar.some(function (q) { return q.distanceTo(p) < 40; })) lugaresEvitar.push(p);
    });
    if (lugaresEvitar.length) cuerpo.exclude_locations = lugaresEvitar.map(function (p) { return { lat: p.lat, lon: p.lng }; });
  }
  if (a.rumbo != null) { cuerpo.locations[0].heading = a.rumbo; cuerpo.locations[0].heading_tolerance = 45; }
  if (b.rumbo != null) { cuerpo.locations[1].heading = b.rumbo; cuerpo.locations[1].heading_tolerance = 45; }
  return conTiempoLimite('https://valhalla1.openstreetmap.de/route', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo)
  }, 30).then(function (r) {
    return r.json().then(function (d) {
      if (!r.ok) {
        var e = new Error('Valhalla ' + r.status);
        if (d && /no.*(path|route)|no suitable edges/i.test(d.error || '')) {
          e.mensaje = 'No encontré una ruta por donde pueda pasar tu camión entre esos dos puntos. ' +
                      'Probá con un punto de salida o llegada sobre una calle más grande.';
        }
        throw e;
      }
      return d;
    });
  }).then(function (d) {
    var viajes = [d.trip].concat((d.alternates || []).map(function (a) { return a.trip; }));
    return viajes.map(function (trip) {
      var pasos = [], puntos = [], vueltas = 0, rangosTierra = [];
      trip.legs.forEach(function (leg) {
        var base = puntos.length;
        puntos = puntos.concat(decodificarPolilinea(leg.shape, 6));
        leg.maneuvers.forEach(function (m) {
          // "rough" es de la maniobra entera: en una de 150 km con un poco de ripio marcaba todo como tierra
          if (m.rough && m.end_shape_index != null && m.length <= 3) rangosTierra.push([base + (m.begin_shape_index || 0), base + m.end_shape_index]);
          var esVuelta = [10, 11, 14, 15].indexOf(m.type) !== -1;   // derecha, cerrada der., cerrada izq., izquierda
          pasos.push({ texto: aCastellano(m.instruction), km: m.length, ini: base + (m.begin_shape_index || 0), vuelta: esVuelta,
                       calle: (m.street_names || [])[0] || null, cartel: cartelValhalla(m.sign) });
          if (esVuelta) vueltas++;
        });
      });
      anotarTierra(puntos, rangosTierra);
      return { servicio: 'Valhalla (servicio de respaldo, menos confiable)', puntos: puntos,
               km: trip.summary.length, segundos: trip.summary.time, pasos: pasos, vueltas: vueltas, kmChicas: null };
    });
  });
}

// TomTom Routing (travelMode=truck): medidas del camión en el pedido. Lo que hay que esquivar va como rectángulos
// (TomTom acepta hasta 10): los cuadraditos cercanos se juntan en uno; las zonas de ordenanza, su rectángulo.
var VUELTAS_TOMTOM = { TURN_LEFT: 1, TURN_RIGHT: 1, SHARP_LEFT: 1, SHARP_RIGHT: 1, MAKE_UTURN: 1 };
// v124: ¿es una zona (ordenanza, la Capital) y no un cuadradito de 4–24 m para esquivar un lugar? Antes se miraba solo
// la cantidad de puntos (> 5): las zonas de 4 esquinas (microcentro de Tucumán, Bahía Blanca, Catamarca) quedaban como
// "lugar chico" y los servicios de respaldo las cruzaban.
function esZonaGrande(a) {
  if (a.length > 5) return true;
  var b = L.latLngBounds(a.map(function (q) { return [q[1], q[0]]; }));
  return b.getNorth() - b.getSouth() > 0.0006 || b.getEast() - b.getWest() > 0.0008;   // más de ~65 m
}
function rectangulosTomTom(evitar) {
  var cajas = [];
  var lista = (evitar || []).filter(esZonaGrande)
    .concat((evitar || []).filter(function (a) { return !esZonaGrande(a); }).reverse());
  lista.forEach(function (anillo) {   // primero las zonas; después los lugares, los más nuevos primero
    var b = L.latLngBounds(anillo.map(function (q) { return [q[1], q[0]]; }));
    var junto = cajas.filter(function (c) { return c.pad(0.0).getCenter().distanceTo(b.getCenter()) < 300 && !esZonaGrande(anillo); })[0];
    if (junto) junto.extend(b); else cajas.push(b);
  });
  return cajas.slice(0, 10).map(function (b) {
    return { southWestCorner: { latitude: b.getSouth(), longitude: b.getWest() },
             northEastCorner: { latitude: b.getNorth(), longitude: b.getEast() } };
  });
}
function rutaTomTom(evitar, a, b, conAlternativas) {
  a = a || ruta.desde.latlng; b = b || ruta.hasta.latlng;
  var q = 'key=' + encodeURIComponent(claveTomTom()) + '&travelMode=truck&vehicleCommercial=true' +
          '&vehicleWeight=' + Math.round(camion.peso * 1000) + '&vehicleHeight=' + camion.altura +
          '&vehicleLength=' + camion.largo + '&vehicleWidth=' + CAMION_ANCHO +
          '&instructionsType=text&language=es-ES&routeType=fastest&traffic=false&sectionType=unpaved&sectionType=lanes&avoid=unpavedRoads' +
          (ruta.sinPeajes ? '&avoid=tollRoads' : '') +
          (conAlternativas ? '&maxAlternatives=2' : '') + (a.rumbo != null ? '&vehicleHeading=' + a.rumbo : '');
  var url = 'https://api.tomtom.com/routing/1/calculateRoute/' + a.lat.toFixed(6) + ',' + a.lng.toFixed(6) + ':' +
            b.lat.toFixed(6) + ',' + b.lng.toFixed(6) + '/json?' + q;
  var rect = rectangulosTomTom(evitar);
  var op = rect.length ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
                           body: JSON.stringify({ avoidAreas: { rectangles: rect } }) } : {};
  return conTiempoLimite(url, op, 30).then(function (r) {
    if (!r.ok) throw new Error('TomTom ' + r.status);
    return r.json();
  }).then(function (d) {
    if (!d.routes || !d.routes.length) throw new Error('TomTom sin ruta');
    return d.routes.map(function (rt) {
      var puntos = [];
      rt.legs.forEach(function (leg) { leg.points.forEach(function (p) { puntos.push([p.latitude, p.longitude]); }); });
      anotarTierra(puntos, (rt.sections || []).filter(function (s) { return s.sectionType === 'UNPAVED'; })
        .map(function (s) { return [s.startPointIndex, s.endPointIndex]; }));
      anotarCarriles(puntos, (rt.sections || []).filter(function (s) { return s.sectionType === 'LANES'; }));   // v97
      var ins = (rt.guidance && rt.guidance.instructions) || [], pasos = [], vueltas = 0;
      // a veces trae dos "Ha llegado" (uno antes de tiempo): queda solo el último
      ins = ins.filter(function (it, k) { return !/^ARRIVE/.test(it.maneuver || '') || k === ins.length - 1; });
      ins.forEach(function (it, k) {
        var sig = ins[k + 1], esVuelta = !!VUELTAS_TOMTOM[it.maneuver];
        if (esVuelta) vueltas++;
        pasos.push({ texto: aCastellano(String(it.message || '').replace(/^Salga de /, 'Salí por ')),
                     km: ((sig ? sig.routeOffsetInMeters : rt.summary.lengthInMeters) - (it.routeOffsetInMeters || 0)) / 1000,
                     ini: it.pointIndex != null ? Math.min(it.pointIndex, puntos.length - 1) : null, vuelta: esVuelta,
                     calle: it.street || null,
                     cartel: it.exitNumber || (it.roadNumbers && it.roadNumbers.length) || it.signpostText
                       ? { salida: it.exitNumber || '', rutas: it.roadNumbers || [], hacia: it.signpostText || '' } : null });
      });
      return { servicio: 'TomTom (camión)', puntos: puntos, km: rt.summary.lengthInMeters / 1000,
               segundos: rt.summary.travelTimeInSeconds, pasos: pasos, vueltas: vueltas, kmChicas: null };
    });
  });
}

// Formato "polyline" de Valhalla (6 decimales)
function decodificarPolilinea(texto, decimales) {
  var factor = Math.pow(10, decimales), i = 0, lat = 0, lng = 0, puntos = [];
  while (i < texto.length) {
    [0, 1].forEach(function (k) {
      var resultado = 0, corrimiento = 0, b;
      do { b = texto.charCodeAt(i++) - 63; resultado |= (b & 0x1f) << corrimiento; corrimiento += 5; } while (b >= 0x20);
      var delta = (resultado & 1) ? ~(resultado >> 1) : (resultado >> 1);
      if (k === 0) lat += delta; else lng += delta;
    });
    puntos.push([lat / factor, lng / factor]);
  }
  return puntos;
}

// --- Mostrar ---
function quitarLineasRuta() {
  ponerDatos('ruta', []);
  ponerDatos('curvas', []);
  ponerDatos('ruta-letras', []);
  ruta.lineas = [];
  ruta.linea = null;
}

// Al cambiar las medidas, la ruta calculada (y su revisión) ya no vale: hay que calcularla de nuevo
function anularRutaCalculada() {
  if (nav.activo) terminarNavegacion('Cambiaste las medidas del camión: calculá la ruta de nuevo.');
  if (!ruta.opciones) return;
  ruta.numeroCalculo = (ruta.numeroCalculo || 0) + 1;   // descarta cálculos en curso
  quitarLineasRuta();
  ruta.opciones = null;
  if (ruta.desde && ruta.hasta) calcularRuta();   // con las medidas nuevas
}

function borrarRuta() {
  ruta.numeroCalculo = (ruta.numeroCalculo || 0) + 1;   // un cálculo que todavía no terminó ya no se muestra
  borrarViajeGuardado();   // v113
  quitarLineasRuta();
  ruta.opciones = null;
  ruta.saleEn = null;   // v125
  ruta.paradas.slice().forEach(function (c) { sacarParada(c, true); });
  ['desde', 'hasta'].forEach(function (cual) {
    if (ruta.marcas[cual]) ruta.marcas[cual].remove();
    ruta.marcas[cual] = null; ruta[cual] = null;
    var input = document.getElementById('ruta-' + cual);
    if (input) input.value = '';
  });
  var salida = document.getElementById('ruta-resultado');
  if (salida) { salida.hidden = true; salida.innerHTML = ''; }
  document.getElementById('borrar-ruta').hidden = true;
  modoResultado(false);
}

// ===== v89: "Para el viaje": descansos, tramos sin estaciones de servicio y clima en el camino =====
// Ideas propias (el chofer pidió "cosas innovadoras que sirvan mucho"). Todo es orientativo y así se dice en la tarjeta.
var DESCANSO = { cadaSeg: 2.5 * 3600, paradoReinicia: 15 * 60, sinEstacionKm: 150 };
var TIPOS_DESCANSO = { parador: 0, estacionamiento: 5, combustible: 10 };   // cuanto menos, mejor para parar
// Hora en que se pasa por el km (tiempo de la ruta, en proporción a la distancia)
// v125: A QUÉ HORA SALÍS (tarjeta de la ruta: "Salgo ahora ▾"). Antes todo suponía que salías ya: los feriados, el
// clima, los descansos y los horarios de las ordenanzas (RP 307 a Tafí) se calculaban mal si armabas el viaje la noche
// anterior. ruta.saleEn = momento elegido (o nada = ahora). Navegando siempre es "ahora".
function horaSalida() {
  var ahora = Date.now();
  return (typeof nav !== 'undefined' && nav && nav.activo) || !ruta.saleEn || ruta.saleEn < ahora ? ahora : ruta.saleEn;
}
function horaEnKm(r, km) { return new Date(horaSalida() + (r.segundos || 0) * Math.min(1, km / (r.km || 1)) * 1000); }
function opcionesSalida() {
  var ahora = new Date(), res = [{ t: 0, texto: 'Salgo ahora' }];
  [1, 2, 3, 4, 6, 8].forEach(function (h) { res.push({ t: ahora.getTime() + h * 3600000, texto: 'Salgo en ' + h + (h === 1 ? ' hora' : ' horas') }); });
  [4, 5, 6, 7, 8, 10, 14, 18, 22].forEach(function (h) {
    var d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + 1, h, 0, 0);
    res.push({ t: d.getTime(), texto: 'Salgo mañana a las ' + h });
  });
  return res;
}
function htmlSalida(r) {
  var elegida = ruta.saleEn && ruta.saleEn > Date.now() ? ruta.saleEn : 0, llega = horaEnKm(r, r.km);
  var ops = opcionesSalida();
  if (elegida && !ops.some(function (o) { return Math.abs(o.t - elegida) < 60000; })) {
    ops.push({ t: elegida, texto: 'Salgo ' + horaViaje(new Date(elegida)) });
  }
  return '<div class="ruta-salida">🕐 <select id="salgo-a" aria-label="A qué hora salís">' + ops.map(function (o) {
    return '<option value="' + o.t + '"' + (Math.abs(o.t - elegida) < 60000 ? ' selected' : '') + '>' + esc(o.texto) + '</option>';
  }).join('') + '</select><span>llegás ' + esc(horaViaje(llega)) + '</span></div>';
}
// Las ordenanzas con horario (prohibido de 5 a 23 los fines de semana...) se miran a la hora en que PASÁS por ahí, no a
// la de ahora: rojo si vas a pasar en horario prohibido, amarillo si no.
function ajustarHorarios(r) {
  if (!r || !r.avisos || !r.puntos) return;
  var cambio = false, acum = null;
  r.avisos.forEach(function (a) {
    var p = a.capa && a.capa.feature && a.capa.feature.properties;
    if (!p || !p.horario || a.feriado || a.posible || a.orden == null) return;
    if (p.peso_desde && camion && camion.peso <= p.peso_desde) return;
    if (!acum) {
      acum = [0];
      for (var i = 1; i < r.puntos.length; i++) acum.push(acum[i - 1] + L.latLng(r.puntos[i - 1]).distanceTo(r.puntos[i]));
    }
    var total = acum[acum.length - 1] || 1, km = (acum[Math.min(a.orden, acum.length - 1)] || 0) / total * (r.km || 0);
    var cuando = horaEnKm(r, km), prohibido = enHorario(p.horario, cuando), h = horarioDe(p) || {};
    if (a.textoBase == null) { a.textoBase = String(a.texto).replace(/ \(hasta las [^)]*\)$/, ''); a.zonasBase = a.zonas; }
    a.rojo = prohibido;
    a.color = prohibido ? COLORES.no : COLORES.sin_dato;
    a.texto = (prohibido ? a.textoBase.replace(/^Verificar: /, '') : a.textoBase) + ' (pasás ' + horaViaje(cuando) + ': ' +
              (prohibido ? 'a esa hora está PROHIBIDO' + (h.texto ? ', ' + h.texto : '') + '; salí a otra hora o buscá otro camino)'
                         : 'a esa hora se puede' + (h.texto ? '; prohibido ' + h.texto : '') + ')');
    cambio = true;
  });
  if (!cambio) return;
  r.avisos.sort(function (a, b) { return (a.rojo ? 0 : 1) - (b.rojo ? 0 : 1) || (a.orden || 0) - (b.orden || 0); });
  r.rojos = r.avisos.filter(function (x) { return x.rojo; }).length;
}
function horaViaje(d) {
  var hoy = new Date(), dias = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) -
                                          new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())) / 86400000);
  var hhmm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  return (dias === 1 ? 'mañana ' : dias > 1 ? 'en ' + dias + ' días, ' : '') + hhmm;
}
// Dónde parar a descansar: cada ~2 h 30 min de viaje, el mejor lugar (parador > estacionamiento > estación;
// "para camiones" suma) entre 50 km antes y 15 km después de ese punto. Si no hay nada cargado, se dice igual.
function descansosSugeridos(r, lugares) {
  var res = [], usados = {};
  if (!lugares || !r.segundos || r.segundos < DESCANSO.cadaSeg + 1800) return res;
  for (var s = DESCANSO.cadaSeg; s < r.segundos - 1800; s += DESCANSO.cadaSeg) {
    var kmObj = r.km * s / r.segundos, mejor = null;
    lugares.forEach(function (x, i) {
      var p = x.l.feature.properties, base = TIPOS_DESCANSO[p.tipo];
      if (base == null || usados[i] || x.km < kmObj - 50 || x.km > kmObj + 15) return;
      var puntos = Math.abs(x.km - kmObj) + base - (p.camiones ? 15 : 0);
      if (!mejor || puntos < mejor.puntos) mejor = { i: i, puntos: puntos };
    });
    if (mejor) usados[mejor.i] = true;
    res.push({ kmObj: kmObj, i: mejor ? mejor.i : null });
  }
  return res;
}
// Tramos largos sin ninguna estación de servicio cargada (solo si ya están bajados todos los datos del camino:
// si no, avisaría de más)
// (estaciones a menos de 3 km de la ruta: las de un pueblo al costado también sirven)
function tramosSinCombustible(r) {
  if (!r.km || r.km < DESCANSO.sinEstacionKm) return [];
  if (celdasEnRutas(paisLugares.celdas, [r.puntos]).some(function (c) { return !paisLugares.listas[c.archivo]; })) return [];
  if (zonasEnRutas([r.puntos]).some(function (z) { return z.lugares && !zonasExtrasListas[z.id]; })) return [];
  var kms = [0].concat(lugaresEnRuta(r.puntos, 3000, 'combustible').map(function (x) { return x.km; })).concat([r.km]), res = [];
  for (var i = 1; i < kms.length; i++) {
    if (kms[i] - kms[i - 1] >= DESCANSO.sinEstacionKm) {
      res.push({ desde: kms[i - 1], hasta: kms[i], primero: i === 1, ultimo: i === kms.length - 1 });
    }
  }
  return res;
}
function htmlParaElViaje(r) {
  var html = '', huecos = tramosSinCombustible(r), descansos = descansosSugeridos(r, r.lugares);
  huecos.forEach(function (h) {
    var donde = h.primero && h.ultimo ? 'en todo el viaje'
              : h.primero ? 'desde la salida hasta el km ' + Math.round(h.hasta)
              : h.ultimo ? 'desde el km ' + Math.round(h.desde) + ' hasta la llegada'
              : 'entre el km ' + Math.round(h.desde) + ' y el km ' + Math.round(h.hasta);
    html += '<div class="ruta-viaje-aviso">⛽ <b>' + Math.round(h.hasta - h.desde) + ' km sin estaciones de servicio</b> ' +
            esc(donde) + ' (ninguna a menos de 3 km de la ruta). Cargá antes: puede haber alguna que no está en el mapa.</div>';
  });
  if (descansos.length) {
    html += '<details class="ruta-pasos"><summary>☕ Dónde parar a descansar (cada 2 h 30 min)</summary><ul class="ruta-lista">';
    descansos.forEach(function (d) {
      var hora = horaViaje(horaEnKm(r, d.i != null ? r.lugares[d.i].km : d.kmObj));
      if (d.i == null) {
        html += '<li><span class="ruta-sin-lugar"><span class="ruta-lista-icono">☕</span><span class="ruta-lugar-km">km ' +
                Math.round(d.kmObj) + '</span> ' + esc(hora) + ' · no hay lugares cargados cerca: buscá un lugar seguro</span></li>';
        return;
      }
      var x = r.lugares[d.i], p = x.l.feature.properties, tipo = LUGAR_POR_ID[p.tipo];
      html += '<li><button type="button" data-lugar="' + d.i + '"><span class="ruta-lista-icono">' + tipo.icono + '</span>' +
              '<span class="ruta-lugar-km">km ' + Math.round(x.km) + '</span> ' + esc(hora + ' · ' + (p.nombre || tipo.uno)) +
              (p.camiones ? ' <small>para camiones</small>' : '') + '</button></li>';
    });
    html += '</ul></details>';
  }
  return html;
}

// --- Clima en el camino (Open-Meteo: gratis, sin cuenta; datos CC BY 4.0, se nombra la fuente) ---
// Se mira el pronóstico de CADA punto del camino a la hora en que vas a pasar por ahí: ráfagas de viento (peligrosas con
// el semi vacío), lluvia fuerte, tormenta, niebla, hielo o nieve. Y en los caminos de tierra, cuánto llueve en el día antes.
var CLIMA = { rafagas: 60, rafagasFuertes: 75, lluviaMmH: 4, visibilidadM: 800, lluviaTierraMm: 5 };
var TIPOS_CLIMA = {
  tormenta: { icono: '⛈️', titulo: 'Tormenta', voz: 'tormenta', color: '#7b4fc9' },
  hielo: { icono: '❄️', titulo: 'Puede haber hielo o nieve', voz: 'puede haber hielo o nieve', color: '#3a8fd6' },
  lluvia: { icono: '🌧️', titulo: 'Lluvia fuerte', voz: 'lluvia fuerte', color: '#2f6fb5' },
  niebla: { icono: '🌫️', titulo: 'Niebla: poca visibilidad', voz: 'niebla, poca visibilidad', color: '#7d8794' },
  viento: { icono: '💨', titulo: 'Viento fuerte', voz: 'viento fuerte', color: '#c27a00' },
  barro: { icono: '🟫', titulo: 'Camino de tierra mojado', voz: 'camino de tierra mojado', color: '#a0662b' }
};
function climaEnRuta(r) {
  if (r.climaPedido) return r.climaPedido;
  var pts = r.puntos, acum = [0];
  for (var i = 1; i < pts.length; i++) acum.push(acum[i - 1] + L.latLng(pts[i - 1]).distanceTo(pts[i]));
  var total = acum[acum.length - 1] || 1, paso = Math.max(12000, total / 45), muestras = [], j = 0;
  for (var m = 0; m < total; m += paso) {
    while (j < pts.length - 1 && acum[j + 1] < m) j++;
    muestras.push({ i: j, km: m / 1000 });
  }
  muestras.push({ i: pts.length - 1, km: total / 1000 });
  tramosDeTierra(pts).filter(function (x) { return x.m >= 300; }).slice(0, 8).forEach(function (x) {
    muestras.push({ i: x.i0, km: acum[x.i0] / 1000, tierra: x.m });
  });
  var url = 'https://api.open-meteo.com/v1/forecast?latitude=' +
            muestras.map(function (x) { return pts[x.i][0].toFixed(3); }).join(',') +
            '&longitude=' + muestras.map(function (x) { return pts[x.i][1].toFixed(3); }).join(',') +
            '&hourly=wind_gusts_10m,precipitation,weather_code,visibility,temperature_2m,snowfall' +
            '&past_days=1&forecast_days=3&timezone=GMT&timeformat=unixtime&wind_speed_unit=kmh';
  var salida = horaSalida();   // v125
  r.climaPedido = conTiempoLimite(url, {}, 15).then(function (resp) {
    if (!resp.ok) throw new Error('Open-Meteo ' + resp.status);
    return resp.json();
  }).then(function (d) {
    if (!Array.isArray(d)) d = [d];
    var marcas = [];   // { tipo, k (número de muestra), km, i, valor, t }
    muestras.forEach(function (x, k) {
      var h = d[k] && d[k].hourly;
      if (!h || !h.time) return;
      var t = salida / 1000 + (r.segundos || 0) * Math.min(1, x.km / (total / 1000)), n = -1;
      for (var q = 0; q < h.time.length; q++) if (Math.abs(h.time[q] - t) <= 1800) { n = q; break; }
      if (n < 0) return;   // más allá del pronóstico
      if (x.tierra) {
        var mm = 0;
        for (var q2 = 0; q2 < h.time.length; q2++) if (h.time[q2] > t - 86400 && h.time[q2] <= t) mm += h.precipitation[q2] || 0;
        if (mm >= CLIMA.lluviaTierraMm) marcas.push({ tipo: 'barro', k: k, km: x.km, i: x.i, valor: Math.round(mm), t: t });
        return;
      }
      var cod = h.weather_code[n], pr = h.precipitation[n] || 0, vis = h.visibility ? h.visibility[n] : null;
      var temp = h.temperature_2m[n], nieve = h.snowfall ? h.snowfall[n] : 0, raf = h.wind_gusts_10m[n] || 0;
      if (cod >= 95) marcas.push({ tipo: 'tormenta', k: k, km: x.km, i: x.i, t: t });
      if (nieve > 0 || [56, 57, 66, 67].indexOf(cod) >= 0 || (temp != null && temp <= 1 && pr > 0.1)) {
        marcas.push({ tipo: 'hielo', k: k, km: x.km, i: x.i, t: t });
      }
      if (pr >= CLIMA.lluviaMmH || cod === 65 || cod === 82) marcas.push({ tipo: 'lluvia', k: k, km: x.km, i: x.i, valor: pr, t: t });
      if ((vis != null && vis < CLIMA.visibilidadM) || cod === 45 || cod === 48) marcas.push({ tipo: 'niebla', k: k, km: x.km, i: x.i, t: t });
      if (raf >= CLIMA.rafagas) marcas.push({ tipo: 'viento', k: k, km: x.km, i: x.i, valor: Math.round(raf), t: t });
    });
    // muestras seguidas con lo mismo = un solo aviso ("entre el km 320 y el 410")
    var grupos = [];
    marcas.forEach(function (mk) {
      var g = grupos.filter(function (x) { return x.tipo === mk.tipo && mk.tipo !== 'barro' && mk.k - x.kFin <= 1; })[0];
      if (g) { g.kFin = mk.k; g.kmFin = mk.km; g.valor = Math.max(g.valor || 0, mk.valor || 0); }
      else grupos.push({ tipo: mk.tipo, kFin: mk.k, kmIni: mk.km, kmFin: mk.km, i: mk.i, valor: mk.valor, t: mk.t });
    });
    return grupos.map(function (g) {
      var T = TIPOS_CLIMA[g.tipo], donde = g.kmFin - g.kmIni >= 5
        ? 'entre el km ' + Math.round(g.kmIni) + ' y el ' + Math.round(g.kmFin) : 'en el km ' + Math.round(g.kmIni);
      var detalle = '', voz = T.voz;
      if (g.tipo === 'viento') {
        detalle = 'ráfagas de hasta ' + g.valor + ' km/h' + (g.valor >= CLIMA.rafagasFuertes ? ' (cuidado si vas vacío o con carga alta)' : '');
        voz += ', ráfagas de ' + g.valor + ' kilómetros por hora';
      }
      if (g.tipo === 'barro') detalle = 'unos ' + g.valor + ' mm de lluvia en las 24 h antes de que pases; puede estar intransitable';
      var texto = T.titulo + ' ' + donde + (detalle ? ': ' + detalle : '');
      return { tipo: g.tipo, texto: T.icono + ' ' + texto + ' (cuando pases, ' + horaViaje(new Date(g.t * 1000)) + ')',
               corto: T.icono + ' ' + T.titulo + (detalle ? ': ' + detalle : ''), voz: voz, color: T.color, i: g.i, latlng: L.latLng(pts[g.i]), km: g.kmIni };
    });
  }).catch(function (e) { console.warn('Sin clima:', e.message); return null; });
  return r.climaPedido;
}
// --- v93: guardar el mapa del viaje para cuando no haya señal (el chofer, camino a Ojo de Agua por la RN 9: "no se ve
// nada en el mapa"). Sin señal, el mapa de fondo solo muestra lo que ya se miró antes. Al armar la ruta se bajan los
// pedazos del mapa (OpenFreeMap) a lo largo del camino: de cerca (nivel 14, lo que se ve navegando) en una franja de
// ~350 m a cada lado, y de más lejos (12, 10, 8, 6) más ancho. Se guardan aparte (sw.js: 'mapa-camiones-viaje') para
// que no los borre el tope del mapa común. Los datos de restricciones y lugares del camino ya se guardan al calcular.
var MAPA_VIAJE = { cache: 'mapa-camiones-viaje', tope: 6000, maxCerca: 600, maxTotal: 2500, aLaVez: 2, kmMinimo: 15, cercaPuntasM: 25000 };
var mapaViaje = { sesion: 0, listo: {} };
// la dirección de los pedazos (cambia cada semana: .../planet/20261115_080022_pt/{z}/{x}/{y}.pbf). Si el mapa todavía
// no la pidió, se lee del índice del estilo
function plantillaTiles() {
  function sirve(t) { return t && /\{z\}/.test(t) && /\.pbf/.test(t) ? t : null; }
  try {
    var f = gl.getSource('openmaptiles'), t = sirve(f && f.tiles && f.tiles[0]);
    if (t) return Promise.resolve(t);
    var st = gl.getStyle && gl.getStyle(), u = (st && st.sources.openmaptiles && st.sources.openmaptiles.url) ||
             'https://tiles.openfreemap.org/planet';
    return fetch(u).then(function (r) { return r.json(); }).then(function (j) { return sirve(j.tiles && j.tiles[0]); })
      .catch(function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}
function tilesDelViaje(puntos) {
  var NIVELES = [{ z: 6, m: 60000 }, { z: 8, m: 20000 }, { z: 10, m: 4000 }, { z: 12, m: 800 }, { z: 14, m: 300 }];
  function tx(lng, z) { return Math.floor((lng + 180) / 360 * Math.pow(2, z)); }
  function ty(lat, z) {
    var r = lat * Math.PI / 180;
    return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z));
  }
  // muestras cada 250 m sobre el recorrido
  var muestras = [L.latLng(puntos[0])], resto = 0;
  for (var i = 1; i < puntos.length; i++) {
    var a = L.latLng(puntos[i - 1]), b = L.latLng(puntos[i]), d = a.distanceTo(b), m = 250 - resto;
    while (m <= d) { var f = m / d; muestras.push(L.latLng(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f)); m += 250; }
    resto = d - (m - 250);
  }
  muestras.push(L.latLng(puntos[puntos.length - 1]));
  var lista = [], visto = {}, cerca = 0, lleno = false;
  NIVELES.forEach(function (n) {
    muestras.forEach(function (p, im) {
      if (lleno) return;
      // v100: de cerca (nivel 14) solo al salir y al llegar (en un viaje de 1.200 km eran miles de pedazos y se trababa)
      if (n.z === 14 && im * 250 > MAPA_VIAJE.cercaPuntasM && (muestras.length - 1 - im) * 250 > MAPA_VIAJE.cercaPuntasM) return;
      if (lista.length >= MAPA_VIAJE.maxTotal) { lleno = true; return; }
      var dLat = n.m / 110540, dLng = n.m / (111320 * Math.cos(p.lat * Math.PI / 180));
      for (var x = tx(p.lng - dLng, n.z); x <= tx(p.lng + dLng, n.z); x++) {
        for (var y = ty(p.lat + dLat, n.z); y <= ty(p.lat - dLat, n.z); y++) {
          var k = n.z + '/' + x + '/' + y;
          if (visto[k]) continue;
          if (n.z === 14 && ++cerca > MAPA_VIAJE.maxCerca) { lleno = true; return; }
          visto[k] = 1;
          lista.push(k);
        }
      }
    });
  });
  return lista;
}
function mostrarMapaViaje(texto, clase) {
  var caja = document.getElementById('ruta-sin-senal');
  if (caja) caja.innerHTML = texto ? '<p class="' + (clase || '') + '">' + texto + '</p>' : '';
}
function guardarMapaDelViaje(r) {
  if (!r || !r.puntos || r.puntos.length < 2 || (r.km || 0) < MAPA_VIAJE.kmMinimo) return;
  if (!('caches' in window) || !navigator.serviceWorker || !navigator.serviceWorker.controller) return;
  plantillaTiles().then(function (plantilla) { if (plantilla && ruta.linea === r) guardarMapaConPlantilla(r, plantilla); });
}
function guardarMapaConPlantilla(r, plantilla) {
  var clave = plantilla + '|' + r.puntos.length + '|' + r.puntos[0] + '|' + r.puntos[r.puntos.length - 1];
  var LISTO = '📥 Mapa del viaje guardado: lo vas a ver aunque no tengas señal.';
  if (mapaViaje.listo[clave]) { mostrarMapaViaje(LISTO, 'bien'); return; }
  var sesion = ++mapaViaje.sesion;
  var urls = tilesDelViaje(r.puntos).map(function (k) {
    var p = k.split('/');
    return plantilla.replace('{z}', p[0]).replace('{x}', p[1]).replace('{y}', p[2]);
  });
  var i = 0, bien = 0, mal = 0, total = urls.length;
  function avance() {
    if (sesion !== mapaViaje.sesion || ruta.linea !== r) return;
    mostrarMapaViaje('📥 Guardando el mapa del viaje para cuando no haya señal... ' + Math.floor((bien + mal) / total * 100) + '%');
  }
  function siguiente() {
    if (sesion !== mapaViaje.sesion || i >= urls.length) return Promise.resolve();
    var u = urls[i++];
    return fetch(u + '?guardar-viaje=1').then(function (resp) { if (resp.ok) bien++; else mal++; })
      .catch(function () { mal++; })
      .then(function () { if ((bien + mal) % 25 === 0) avance(); return siguiente(); });
  }
  avance();
  var trabajos = [];
  for (var n = 0; n < MAPA_VIAJE.aLaVez; n++) trabajos.push(siguiente());
  Promise.all(trabajos).then(function () {
    if (sesion !== mapaViaje.sesion) return;
    var completo = mal <= total * 0.03;
    if (completo) mapaViaje.listo[clave] = true;
    if (ruta.linea === r) {
      if (completo) mostrarMapaViaje(LISTO, 'bien');
      else mostrarMapaViaje('📥 Guardé ' + Math.floor(bien / total * 100) + '% del mapa del viaje (¿poca señal?). Si podés, ' +
                            'armá la ruta de nuevo con Wi-Fi o buena señal antes de salir.', 'ojo');
    }
    // tope: se borran los más viejos (de viajes anteriores)
    caches.open(MAPA_VIAJE.cache).then(function (c) {
      return c.keys().then(function (ks) {
        for (var j = 0; j < ks.length - MAPA_VIAJE.tope; j++) c.delete(ks[j]);
      });
    }).catch(function () {});
  });
}
// Pone el clima en la tarjeta de la ruta cuando llega (y lo suma a los avisos de la navegación)
function ponerClima(r) {
  climaEnRuta(r).then(function (lista) {
    r.clima = lista;
    var caja = document.getElementById('ruta-clima');
    if (caja && ruta.linea === r) {
      if (!lista) caja.innerHTML = '';
      else if (!lista.length) caja.innerHTML = '<p class="ruta-clima-bien">🌤️ Sin viento fuerte, tormentas, niebla ni hielo en el camino</p>';
      else {
        caja.innerHTML = '<ul class="ruta-lista">' + lista.map(function (c, k) {
          return '<li><button type="button" data-clima="' + k + '"><i style="background:' + c.color + '"></i>' + esc(c.texto) + '</button></li>';
        }).join('') + '</ul><p class="ruta-clima-fuente">Pronóstico del tiempo: Open-Meteo.com</p>';
        caja.querySelectorAll('[data-clima]').forEach(function (b) {
          b.addEventListener('click', function () {
            abrirPanelRuta(false);
            mapa.setView(lista[+b.getAttribute('data-clima')].latlng, Math.max(mapa.getZoom(), 11));
          });
        });
      }
    }
    if (lista && nav.activo && nav.r === r) agregarClimaANav(r);
  });
}
function agregarClimaANav(r) {
  (r.clima || []).forEach(function (c) {
    var n = 'cl' + c.tipo + c.latlng.lat.toFixed(2) + c.latlng.lng.toFixed(2);
    if (nav.avisos.some(function (a) { return a.n === n; })) return;
    nav.avisos.push({ n: n, texto: c.corto, voz: c.voz, rojo: false, icono: '', antes: 5000,
                      dist: nav.acum[Math.min(c.i, nav.acum.length - 1)] });
  });
}

// Navegando: avisa si hace mucho que manejás sin parar (2 h 30 min; parar 15 min o más lo reinicia)
var manejo = { seg: 0, t: 0, parado: null, avisado: 0, timer: null };
function controlarDescanso() {
  var ahora = Date.now(), dt = (ahora - manejo.t) / 1000;
  manejo.t = ahora;
  if (dt > DESCANSO.paradoReinicia) { manejo.seg = 0; manejo.parado = null; manejo.avisado = 0; return; }   // app cerrada un rato
  if (velocidad.kmh == null || velocidad.kmh < 5) {
    manejo.parado = manejo.parado || ahora;
    if (ahora - manejo.parado >= DESCANSO.paradoReinicia * 1000) { manejo.seg = 0; manejo.avisado = 0; }
    return;
  }
  manejo.parado = null;
  manejo.seg += Math.min(dt, 60);
  if (manejo.seg < DESCANSO.cadaSeg || ahora - manejo.avisado < 30 * 60 * 1000) return;
  manejo.avisado = ahora;
  var hecho = (nav.recorrido || 0) / 1000, prox = (nav.r && nav.r.lugares || []).filter(function (x) {
    return TIPOS_DESCANSO[x.l.feature.properties.tipo] != null && x.km > hecho + 0.3;
  })[0];
  var p = prox && prox.l.feature.properties;
  mostrarMensaje('☕ Hace ' + duracion(manejo.seg) + ' que manejás. Te conviene parar a descansar.' +
                 (p ? ' Próximo lugar: ' + (p.nombre || LUGAR_POR_ID[p.tipo].uno) + ', a ' + textoDistancia((prox.km - hecho) * 1000) + '.' : ''));
  clearTimeout(manejo.timer);
  manejo.timer = ocultarMensajeLuego(40000);
  hablar('Ya llevás varias horas manejando. Te conviene parar a descansar un rato.');
}

// ===== v91: restricciones por feriado (fines de semana largos, temporada) =====
// datos/feriados.json (scripts/descargar_feriados.py + feriados_config.json): días y horas, sentido (hacia la Costa /
// hacia CABA), peso desde el que rige y la línea de cada tramo de ruta. Pedido del chofer el 23/11/2026 ("fijate que hay
// restricciones, por ejemplo hoy feriado en algunas rutas"). En el mapa: tramo rojo punteado mientras rige (naranja si
// empieza en las próximas 24 h). En la ruta: se mira A QUÉ HORA pasás por el tramo y en qué sentido; si cae adentro del
// horario es rojo (no se esquiva: son cientos de km) y se dice a qué hora salir para pasar antes o después.
var FERIADO = { cercaM: 90, pasoM: 150, minimoM: 1000, margenAntesMin: 15, margenDespuesMin: 30, prontoH: 24 };
var feriados = { lista: [], version: 0 };
function bajarFeriados() {
  fetch('datos/feriados.json', { cache: 'no-cache' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d || !d.restricciones) return;
      var ahora = Date.now();
      feriados.lista = d.restricciones.map(function (x) {
        x.periodos = x.periodos.map(function (p) { return { desde: Date.parse(p.desde), hasta: Date.parse(p.hasta), sentido: p.sentido || 'ambos' }; });
        x.tramos.forEach(function (t) {
          t.pts = t.coords.map(function (c) { return L.latLng(c[1], c[0]); });
          t.caja = L.latLngBounds(t.pts).pad(0.05);
          // grilla de ~1 km con los pedacitos del tramo (para buscar rápido el más cercano a un punto de la ruta)
          t.grilla = {};
          for (var i = 0; i + 1 < t.pts.length; i++) {
            var a = t.pts[i], b = t.pts[i + 1];
            for (var la = Math.floor(Math.min(a.lat, b.lat) * 100) - 1; la <= Math.floor(Math.max(a.lat, b.lat) * 100) + 1; la++) {
              for (var lo = Math.floor(Math.min(a.lng, b.lng) * 100) - 1; lo <= Math.floor(Math.max(a.lng, b.lng) * 100) + 1; lo++) {
                (t.grilla[la + ',' + lo] = t.grilla[la + ',' + lo] || []).push(i);
              }
            }
          }
        });
        return x;
      }).filter(function (x) { return x.periodos.some(function (p) { return p.hasta > ahora; }); });
      feriados.version++;
      dibujarFeriados();
      avisarFeriadoAlAbrir();
      if (ruta.opciones && ruta.opciones.length && ruta.elegida != null && !nav.activo &&
          document.getElementById('empezar-manejo')) mostrarRuta(ruta.elegida, true);
    })
    .catch(function () {});
}
// ¿le toca a este camión? (sin peso cargado: sí, por las dudas)
function feriadoAplica(x) { return !x.peso_desde || !camion || !camion.peso || camion.peso > x.peso_desde; }
var DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
function horaRedonda(ms) {
  var d = new Date(ms), h = d.getHours(), m = d.getMinutes();
  if (h === 0 && m === 0) return '24';
  return m ? h + ':' + ('0' + m).slice(-2) : String(h);
}
// "lunes 23 de 14 a 24 h" (si termina a la medianoche se dice 24; si sigue al otro día, "hasta el martes 24 a las 6 h")
var MESES_FERIADO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre',
                     'noviembre', 'diciembre'];
// "jueves 24" si es en los próximos 6 días; si no, "jueves 24 de diciembre"
function diaFeriado(d) {
  var txt = DIAS_SEMANA[d.getDay()] + ' ' + d.getDate();
  return d.getTime() - Date.now() > 6 * 86400000 ? txt + ' de ' + MESES_FERIADO[d.getMonth()] : txt;
}
function textoPeriodo(p) {
  var a = new Date(p.desde), b = new Date(p.hasta - 1);
  var dia = (a.toDateString() === new Date().toDateString() ? 'hoy ' : 'el ') + diaFeriado(a);
  if (a.toDateString() === b.toDateString()) return dia + ' de ' + horaRedonda(p.desde) + ' a ' + horaRedonda(p.hasta) + ' h';
  return 'desde ' + dia + ' a las ' + horaRedonda(p.desde) + ' h hasta el ' + diaFeriado(new Date(p.hasta)) +
         ' a las ' + horaRedonda(p.hasta) + ' h';
}
// t (opcional): tramo con su forma de decir el sentido (Ruta 88: "hacia Necochea" / "hacia Mar del Plata")
function textoSentido(s, t) {
  if (t && t.hacia && t.hacia[s]) return t.hacia[s];
  return s === 'caba' ? 'hacia CABA' : s === 'costa' ? 'hacia la Costa' : 'en los dos sentidos';
}
// El período que importa ahora: el que rige, o el próximo que empieza en menos de 24 h
function periodoCercano(x, ms) {
  var ahora = ms || Date.now();
  return x.periodos.filter(function (p) { return p.hasta > ahora && p.desde < ahora + FERIADO.prontoH * 3600000; })
                   .sort(function (a, b) { return a.desde - b.desde; })[0] || null;
}
function dibujarFeriados() {
  var feats = [], ahora = Date.now();
  feriados.lista.forEach(function (x, i) {
    if (!feriadoAplica(x)) return;
    var p = periodoCercano(x);
    if (!p) return;
    x.tramos.forEach(function (t, k) {
      feats.push({ type: 'Feature', properties: { i: i, k: k, e: p.desde <= ahora ? 'ahora' : 'pronto' },
                   geometry: { type: 'LineString', coordinates: t.coords } });
    });
  });
  ponerDatos('feriados', feats);
}
// cada 5 minutos: lo que empezó o terminó cambia de color (o desaparece)
setInterval(function () { if (feriados.lista.length) dibujarFeriados(); }, 5 * 60 * 1000);

// "Autopista..., Ramal..., Autovía 2" (sin repetir: el ramal son varios pedazos)
function nombresTramos(x) {
  return x.tramos.map(function (q) { return q.nombre; }).filter(function (n, i, l) { return l.indexOf(n) === i; }).join(', ');
}
function armarCartelFeriado(x, t) {
  var ahora = Date.now(), p = periodoCercano(x), rige = p && p.desde <= ahora;
  var html = '<div class="cartel-tipo">🚫 Restricción por feriado</div>';
  html += '<div class="cartel-valor">' + esc(t.nombre) + '</div>';
  html += '<div class="cartel-calle">' + esc(t.texto) + '</div>';
  var titulo, nota;
  if (!feriadoAplica(x)) {
    titulo = 'PASÁS';
    nota = 'Es para camiones de más de ' + toneladas(x.peso_desde) + ' y el tuyo pesa ' + toneladas(camion.peso) + '.';
    html += '<div class="veredicto si">' + esc(titulo) + '<small>' + esc(nota) + '</small></div>';
  } else if (p) {
    var empieza = new Date(p.desde), hoy = empieza.toDateString() === new Date().toDateString();
    titulo = (rige ? 'AHORA NO PODÉS CIRCULAR ' : 'DESDE ' + (hoy ? '' : 'EL ' + DIAS_SEMANA[empieza.getDay()] + ' ' + empieza.getDate() + ' ') +
              'LAS ' + horaRedonda(p.desde) + ' H NO PODÉS CIRCULAR ').toUpperCase() + textoSentido(p.sentido, t).toUpperCase();
    nota = 'Camiones de más de ' + toneladas(x.peso_desde) + ': prohibido ' + textoPeriodo(p) +
           (p.sentido !== 'ambos' ? '. En el otro sentido podés pasar.' : '.');
    html += '<div class="veredicto ' + (rige ? 'no' : 'sin_dato') + '">' + esc(titulo) + '<small>' + esc(nota) + '</small></div>';
  }
  var otros = x.periodos.filter(function (q) { return q.hasta > ahora; });
  if (otros.length) {
    html += '<div class="cartel-linea"><b>Días y horas:</b></div><ul class="cartel-lista">' + otros.map(function (q) {
      return '<li>' + esc(textoPeriodo(q) + ', ' + textoSentido(q.sentido, t)) + '</li>';
    }).join('') + '</ul>';
  }
  html += '<div class="cartel-linea">' + esc(x.titulo) + '. Rige en: ' + esc(nombresTramos(x)) + '.</div>';
  if (x.excepciones) html += '<div class="cartel-detalle">' + esc(x.excepciones) + '</div>';
  html += '<div class="cartel-fuente">Fuente: ' + esc(x.organismo || 'Vialidad') +
          (x.fuente_url ? ' · <a href="' + esc(x.fuente_url) + '" target="_blank" rel="noopener">' + esc(x.fuente_texto || 'ver la noticia') + '</a>' : '') +
          '. Puede cambiar a último momento: escuchá la radio o preguntá en los peajes.</div>';
  return html;
}

// Al abrir la página: si hay una restricción ahora (o en las próximas 24 h) cerca de lo que estás mirando, un cartel
// arriba (una vez por período)
function avisarFeriadoAlAbrir() {
  var centro = mapa.getCenter(), ahora = Date.now();
  feriados.lista.forEach(function (x) {
    if (!feriadoAplica(x)) return;
    var p = periodoCercano(x);
    if (!p) return;
    var cerca = x.tramos.some(function (t) { return t.caja.pad(1.5).contains(centro); });
    if (!cerca) return;
    var clave = x.id + '|' + p.desde;
    if (leerGuardado('mapa-camiones:feriado-visto') === clave) return;
    guardar('mapa-camiones:feriado-visto', clave);
    mostrarMensaje('🚫 ' + (p.desde <= ahora ? 'Ahora rige' : 'Atención') + ': camiones de más de ' + toneladas(x.peso_desde) +
                   ' no pueden circular ' + textoSentido(p.sentido) + ' ' + textoPeriodo(p) + ' por ' +
                   nombresTramos(x) + '. Tocá la ruta marcada en el mapa para ver más.');
  });
}

// Por dónde de la ruta va por un tramo con restricción, y en qué sentido.
// Devuelve [{ x, t, sentido, i0, i1, m0, m1 }] (índices de puntos y metros desde la salida)
function tramosFeriadoEnRuta(puntos) {
  var res = [];
  if (!feriados.lista.length || puntos.length < 2) return res;
  var activos = feriados.lista.filter(feriadoAplica);
  if (!activos.length) return res;
  var caja = L.latLngBounds(puntos);
  var candidatos = [];
  activos.forEach(function (x) { x.tramos.forEach(function (t) { if (caja.intersects(t.caja)) candidatos.push({ x: x, t: t }); }); });
  if (!candidatos.length) return res;
  var lat0 = puntos[0][0], kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  function rumbo(a, b) { return Math.atan2((b.lng - a.lng) * kx, (b.lat - a.lat) * ky) * 180 / Math.PI; }
  function difAng(a, b) { var d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  // ¿este punto de la ruta (yendo con este rumbo) va por el tramo? -> 'costa' (mismo sentido que el tramo) / 'caba'
  function sobre(c, ll, r) {
    var lista = c.t.grilla[Math.floor(ll.lat * 100) + ',' + Math.floor(ll.lng * 100)];
    if (!lista) return null;
    var mejor = Infinity, rumboT = 0;
    for (var n = 0; n < lista.length; n++) {
      var a = c.t.pts[lista[n]], b = c.t.pts[lista[n] + 1];
      var ax = (a.lng - ll.lng) * kx, ay = (a.lat - ll.lat) * ky, bx = (b.lng - ll.lng) * kx, by = (b.lat - ll.lat) * ky;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
      var u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2));
      var d = Math.hypot(ax + u * dx, ay + u * dy);
      if (d < mejor) { mejor = d; rumboT = rumbo(a, b); }
    }
    if (mejor > FERIADO.cercaM) return null;
    var dif = difAng(r, rumboT);
    return dif < 40 ? 'costa' : dif > 140 ? 'caba' : null;   // en el medio: la cruza, no va por ella
  }
  // muestras cada ~150 m sobre la ruta
  var acum = 0, sig = 0, abiertos = {};
  function cerrar(clave) {
    var a = abiertos[clave];
    delete abiertos[clave];
    if (a.m1 - a.m0 >= FERIADO.minimoM) res.push(a);
  }
  for (var i = 0; i + 1 < puntos.length; i++) {
    var A = L.latLng(puntos[i]), B = L.latLng(puntos[i + 1]), d = A.distanceTo(B);
    if (d < 1) continue;
    var r = rumbo(A, B);
    while (sig <= acum + d) {
      var f = (sig - acum) / d, ll = L.latLng(A.lat + (B.lat - A.lat) * f, A.lng + (B.lng - A.lng) * f);
      candidatos.forEach(function (c, n) {
        var s = sobre(c, ll, r);
        var clave = n + '|' + s;
        if (s) {
          if (abiertos[clave]) { abiertos[clave].i1 = i + 1; abiertos[clave].m1 = sig; abiertos[clave].ultimo = sig; }
          else abiertos[clave] = { x: c.x, t: c.t, sentido: s, i0: i, i1: i + 1, m0: sig, m1: sig, ultimo: sig };
        }
      });
      // un hueco de más de 600 m (salió del tramo) cierra lo abierto
      Object.keys(abiertos).forEach(function (k) { if (sig - abiertos[k].ultimo > 600) cerrar(k); });
      sig += FERIADO.pasoM;
    }
    acum += d;
  }
  Object.keys(abiertos).forEach(cerrar);
  return res;
}

// Avisos de la ruta por las restricciones de feriado (se agregan a r.avisos; los rojos suman a r.rojos)
function agregarFeriados(r) {
  var versionF = feriados.version + '|' + (camion && camion.peso) + '|' + Math.floor(horaSalida() / 600000);   // v124: + la hora (cada 10 min); v125: la de salida
  if (!r || r.feriadosVersion === versionF) return;
  r.feriadosVersion = versionF;
  r.avisos = (r.avisos || []).filter(function (a) { return !a.feriado; });
  var km = r.km || 1, totalM = 0;
  for (var i = 1; i < r.puntos.length; i++) totalM += L.latLng(r.puntos[i - 1]).distanceTo(r.puntos[i]);
  // un solo aviso por restricción y sentido (antes: uno por pedazo; la Autovía 2 salía partida en dos)
  var grupos = {}, orden = [];
  tramosFeriadoEnRuta(r.puntos).forEach(function (s) {
    var k = s.x.id + '|' + s.sentido, g = grupos[k];
    if (!g) { g = grupos[k] = { x: s.x, t: s.t, sentido: s.sentido, i0: s.i0, m0: s.m0, m1: s.m1, nombres: [] }; orden.push(k); }
    if (s.m0 < g.m0) { g.m0 = s.m0; g.i0 = s.i0; g.t = s.t; }
    g.m1 = Math.max(g.m1, s.m1);
    if (g.nombres.indexOf(s.t.nombre) < 0) g.nombres.push(s.t.nombre);
  });
  orden.map(function (k) { return grupos[k]; }).forEach(function (s) {
    // a qué hora entrás y salís del tramo (tiempo de la ruta en proporción a la distancia)
    var t0 = horaEnKm(r, s.m0 / totalM * km).getTime(), t1 = horaEnKm(r, s.m1 / totalM * km).getTime();
    var cuando = Math.abs(t1 - t0) < 20 * 60000 ? 'a las ' + horaViaje(new Date(t0))
               : 'entre las ' + horaViaje(new Date(t0)) + ' y las ' + horaViaje(new Date(t1));
    var a0 = t0 - FERIADO.margenAntesMin * 60000, a1 = t1 + FERIADO.margenDespuesMin * 60000;
    var mios = s.x.periodos.filter(function (p) { return p.sentido === 'ambos' || p.sentido === s.sentido; });
    var choca = mios.filter(function (p) { return a0 < p.hasta && a1 > p.desde; })[0];
    var ll = L.latLng(r.puntos[s.i0]);
    var nombres = s.nombres.length > 1 ? s.nombres.slice(0, -1).join(', ') + ' y ' + s.nombres[s.nombres.length - 1] : s.nombres[0];
    var sentido = textoSentido(s.sentido, s.nombres.length === 1 ? s.t : null);
    var base = 'Restricción por feriado ' + sentido + ' (' + nombres + '), camiones de más de ' + toneladas(s.x.peso_desde);
    if (choca) {
      // a qué hora salir para pasar antes de que empiece, o después de que termine
      // (con varios horarios seguidos, el corrimiento no puede caer en otro: 4/12 de 18 a 24 y 5/12 de 6 a 14)
      var ahora = Date.now();
      var chocaCon = function (d) { return mios.filter(function (p) { return a0 + d < p.hasta && a1 + d > p.desde; })[0]; };
      var corrA = choca.desde - a1, q;
      for (var v = 0; v < 6 && (q = chocaCon(corrA)); v++) corrA = q.desde - a1;
      var corrD = choca.hasta - a0;
      for (v = 0; v < 6 && (q = chocaCon(corrD)); v++) corrD = q.hasta - a0;
      var salirAntes = ahora + corrA, salirDespues = ahora + corrD;
      var cuandoSalir = function (ms) {
        var d = new Date(ms);
        var hhmm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
        return (d.toDateString() === new Date().toDateString() ? '' : 'el ' + diaFeriado(d) + ' ') + 'a las ' + hhmm;
      };
      var consejo = salirAntes > ahora + 10 * 60000 ? 'Si salís antes, ' + cuandoSalir(salirAntes) + ', pasás antes. ' : '';
      consejo += 'Si salís después, ' + cuandoSalir(salirDespues) + ', pasás cuando ya terminó.';
      r.avisos.push({ feriado: true, rojo: true, color: COLORES.no, latlng: ll, orden: s.i0, capa: null, x: s.x, t: s.t,
                      texto: '⛔ ' + base + ': prohibido ' + textoPeriodo(choca) + '. Pasarías por ahí ' + cuando +
                             '. ' + consejo,
                      corto: 'Restricción por feriado ' + sentido + ' (más de ' + toneladas(s.x.peso_desde) +
                             '): hasta las ' + horaRedonda(choca.hasta) + ' h',
                      voz: 'restricción por feriado para camiones. Tu camión no pasa' });
    } else {
      // no choca pero rige el mismo día (cerca de la hora en que pasás): para que lo tenga en cuenta si se demora
      var cerca = mios.filter(function (p) { return Math.abs(p.desde - t1) < 6 * 3600000 || Math.abs(p.hasta - t0) < 6 * 3600000; })[0];
      if (!cerca) return;
      r.avisos.push({ feriado: true, rojo: false, color: COLORES.sin_dato, latlng: ll, orden: s.i0, capa: null, x: s.x, t: s.t,
                      texto: base + ': prohibido ' + textoPeriodo(cerca) + '. Pasás ' + cuando +
                             (t1 < cerca.desde ? ', antes de que empiece: no te demores.' : ', cuando ya terminó.'),
                      corto: 'Restricción por feriado ' + sentido + ' desde las ' + horaRedonda(cerca.desde) + ' h',
                      voz: 'restricción por feriado para camiones. Verificá' });
    }
  });
  r.avisos.sort(function (a, b) { return (a.rojo ? 0 : 1) - (b.rojo ? 0 : 1) || (a.orden || 0) - (b.orden || 0); });
  r.rojos = r.avisos.filter(function (x) { return x.rojo; }).length;
}

function mostrarRuta(indice, sinMoverMapa) {
  var opciones = ruta.opciones;
  var r = opciones[indice];
  ruta.elegida = indice;
  opciones.forEach(agregarFeriados);   // v91: restricciones por feriado (dependen de la hora en que pasás)
  opciones.forEach(ajustarHorarios);   // v125: ordenanzas con horario, a la hora en que pasás
  quitarLineasRuta();
  // la otra opción, en gris finito, para que se vea por dónde iría
  function linea(o, t, i) {
    return { type: 'Feature', properties: { t: t, i: i },
             geometry: { type: 'LineString', coordinates: o.puntos.map(function (q) { return [q[1], q[0]]; }) } };
  }
  var lineas = [];
  opciones.forEach(function (o, i) { if (i !== indice) lineas.push(linea(o, 'alt', i)); });
  lineas.push(linea(r, 'p', indice));
  ponerDatos('ruta', lineas);
  ponerLetrasRuta(nav.activo ? null : opciones, indice);   // v107
  ruta.linea = r;
  document.getElementById('borrar-ruta').hidden = false;
  if (!nav.activo) guardarViajeLuego(r, false);   // v113

  var avisos = r.avisos || [];
  var sinRevisar = r.sinRevisar && r.sinRevisar.length;
  // Arriba, lo importante (como Google Maps): cuánto tarda, si hay problemas y el botón para salir
  var html = '<div class="ruta-cabeza"><div class="ruta-tiempo"><b>' + duracion(r.segundos) + '</b><span>' +
             numero(r.km, 1) + ' km</span></div>' +
             '<button type="button" id="empezar-manejo" class="boton-ir">▶ Ir</button></div>';
  if (!nav.activo && r.km > 30) html += htmlSalida(r);   // v125: a qué hora salís (viajes de más de 30 km)
  if (r.rojos) {
    html += '<div class="ruta-estado mal">⛔ Pasa por ' + r.rojos + (r.rojos === 1 ? ' lugar' : ' lugares') +
            ' donde NO pasás<small>' + explicarRojos(avisos) + '</small></div>';
  } else if (sinRevisar) {
    html += '<div class="ruta-estado mal">⚠ No pude revisar parte de la ruta<small>No se cargaron los datos de ' +
            esc(r.sinRevisar.join(', ')) + ' (¿mala señal?). Volvé a intentar.</small></div>';
  } else if (avisos.length) {
    html += '<div class="ruta-estado ojo">⚠ ' + avisos.length + (avisos.length === 1 ? ' cosa' : ' cosas') +
            ' para mirar en el camino<small>Están abajo, en "Ver detalles".</small></div>';
  } else {
    html += '<div class="ruta-estado bien">✓ Sin problemas para tu camión</div>';
  }
  html += '<div id="ruta-clima" class="ruta-clima"></div>';   // v89: se llena cuando llega el pronóstico
  html += '<div id="ruta-sin-senal" class="ruta-sin-senal"></div>';   // v93: mapa del viaje guardado para usar sin señal
  html += htmlExtrasViaje(r);   // v124: gasoil estimado y compartir
  if (opciones.length > 1) html += htmlOpcionesRuta(opciones, indice);   // v107: A, B, C
  // Lo demás, escondido
  // abierto solo si hay lugares donde NO pasás (si no, la tarjeta tapaba medio mapa; lo demás se ve al tocar)
  html += '<details class="ruta-mas"' + (r.rojos ? ' open' : '') + '><summary>Ver detalles</summary>';
  if (avisos.length) {
    html += '<ul class="ruta-lista">';
    avisos.forEach(function (a, i) {
      html += '<li><button type="button" data-aviso="' + i + '"><i style="background:' + a.color + '"></i>' + esc(a.texto) + '</button></li>';
    });
    html += '</ul>';
  }
  // v124: se calcula una vez por ruta (la tarjeta se arma 2 o 3 veces), salvo que hayan llegado más controles
  if (!r.controles || r.controlesN !== controles.lista.length) { r.controles = controlesEnRuta(r.puntos); r.controlesN = controles.lista.length; }
  if (r.controles.length) {
    html += '<details class="ruta-pasos"><summary>👮📷 Controles y radares (' + r.controles.length + ')</summary><ul class="ruta-lista">';
    r.controles.forEach(function (c, i) {
      var p = c.item.f.properties, tipo = CONTROLES[p.tipo] || CONTROLES.policial;
      var txt = tipo.nombre + (p.tipo === 'radar' && p.maxima ? ' (máx. ' + maximaCamion(p.maxima) + ' km/h)' : '') +
                (p.nombre && p.nombre !== tipo.nombre ? ': ' + p.nombre : '');
      html += '<li><button type="button" data-control="' + i + '"><span class="ruta-lista-icono">' + tipo.icono + '</span>' +
              esc(txt) + '</button></li>';
    });
    html += '</ul></details>';
  }
  if (!r.curvas) r.curvas = curvasEnRuta(r);   // v108
  ponerCurvasEnMapa(r);
  if (r.curvas.length) {
    html += '<details class="ruta-pasos"><summary>⚠️ Curvas peligrosas en el camino (' + r.curvas.length + ')</summary><ul class="ruta-lista">';
    r.curvas.slice(0, 100).forEach(function (c, i) {
      html += '<li><button type="button" data-curva="' + i + '"><span class="ruta-lista-icono">⚠️</span>' +
              esc('km ' + numero(c.m / 1000, c.m < 10000 ? 1 : 0) + ': ' + c.texto) + '</button></li>';
    });
    html += '</ul></details>';
  }
  r.trenes = pasosTrenEnRuta(r.puntos);   // v105
  if (r.trenes.length) {
    var sinB = r.trenes.filter(function (c) { return sinBarrera(c.item.f.properties); }).length;
    html += '<details class="ruta-pasos"><summary>🚂 Pasos a nivel en el camino (' + r.trenes.length +
            (sinB ? ', ' + sinB + ' sin barrera' : '') + ')</summary><ul class="ruta-lista">';
    r.trenes.slice(0, 150).forEach(function (c, i) {
      var p = c.item.f.properties;
      html += '<li><button type="button" data-tren="' + i + '"><span class="ruta-lista-icono">🚂</span>' +
              esc(nombrePasoTren(p) + (p.calle ? ': ' + p.calle : '')) + '</button></li>';
    });
    html += '</ul></details>';
  }
  r.lugares = lugaresEnRuta(r.puntos).slice(0, 250);
  html += htmlParaElViaje(r);   // v89: tramos sin estaciones y dónde descansar
  if (r.lugares.length) {
    html += '<details class="ruta-pasos"><summary>⛽ Dónde cargar y parar en el camino (' + r.lugares.length + ')</summary>' +
            '<ul class="ruta-lista">';
    var masBarata = null;   // v112: la estación con el gasoil más barato del camino (precio de hace 45 días o menos)
    r.lugares.forEach(function (x) {
      var pr = precioDe(x.l.feature.properties);
      if (pr && pr.g2 && diasDesde(pr.fecha) <= 45 && (!masBarata || pr.g2 < masBarata.g2)) masBarata = { l: x.l, g2: pr.g2 };
    });
    r.lugares.forEach(function (x, i) {
      var p = x.l.feature.properties, tipo = LUGAR_POR_ID[p.tipo];
      var extra = [];
      if (p.camiones) extra.push('para camiones');
      var gas = extraGasoil(p);
      if (gas) extra.push(gas);
      if (masBarata && masBarata.l === x.l) extra.push('💲 la más barata');
      html += '<li><button type="button" data-lugar="' + i + '"><span class="ruta-lista-icono">' + tipo.icono + '</span>' +
              '<span class="ruta-lugar-km">km ' + Math.round(x.km) + '</span> ' +
              esc(p.nombre || tipo.uno) + (extra.length ? ' <small>' + esc(extra.join(' · ')) + '</small>' : '') + '</button></li>';
    });
    html += '</ul></details>';
  }
  if (r.pasos.length) {
    html += '<details class="ruta-pasos"><summary>Indicaciones (' + r.pasos.length + ')</summary><ol>';
    r.pasos.forEach(function (p) {
      html += '<li>' + esc(p.texto) + (p.km ? ' <small>' + (p.km < 1 ? Math.round(p.km * 1000) + ' m' : numero(p.km, 1) + ' km') + '</small>' : '') + '</li>';
    });
    html += '</ol></details>';
  }
  html += '<p class="panel-nota">' + (r.esquivados ? 'Esquivé ' + r.esquivados + (r.esquivados === 1 ? ' lugar' : ' lugares') +
          ' donde tu camión no pasa. ' : '') + resumenFacilidad(r) + '. Tiempo de auto: con camión puede ser más. ' +
          'Calculada por ' + esc(r.servicio) + ' con tus medidas (' + metros(camion.altura) + ', ' + toneladas(camion.peso) +
          ', ' + metros(camion.largo) + '). Respetá siempre la señalización.</p></details>';
  var salida = document.getElementById('ruta-resultado');
  salida.innerHTML = html;
  ponerClima(r);   // v89: el pronóstico llega después (si ya estaba, aparece enseguida)
  guardarMapaDelViaje(r);   // v93
  document.getElementById('empezar-manejo').addEventListener('click', function () { empezarNavegacion(); });
  var selConsumo = document.getElementById('consumo-camion'), botCompartir = document.getElementById('compartir-viaje');   // v124
  if (selConsumo) selConsumo.addEventListener('change', function () {
    consumoCamion = +selConsumo.value || 35;
    guardar(CLAVE_CONSUMO, consumoCamion);
    mostrarRuta(indice, true);
  });
  if (botCompartir) botCompartir.addEventListener('click', compartirViaje);
  var botGuardar = document.getElementById('guardar-destino');   // v126
  if (botGuardar) botGuardar.addEventListener('click', function () {
    if (!ruta.hasta) return;
    var ya = favoritoEn(ruta.hasta.latlng);
    if (ya) { mostrarMensaje('Ya lo tenés guardado como "' + ya.nombre + '".'); ocultarMensajeLuego(3000); return; }
    ofrecerGuardarFavorito(ruta.hasta.latlng, ruta.hasta.nombre);
  });
  var selSalida = document.getElementById('salgo-a');   // v125
  if (selSalida) selSalida.addEventListener('change', function () {
    ruta.saleEn = +selSalida.value || null;
    (ruta.opciones || []).forEach(function (o) { o.climaPedido = null; o.clima = null; });   // el pronóstico es para otra hora
    mostrarRuta(indice, true);
  });
  salida.querySelectorAll('[data-opcion]').forEach(function (b) {
    b.addEventListener('click', function () { mostrarRuta(+b.getAttribute('data-opcion'), true); });
  });
  salida.querySelectorAll('[data-aviso]').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = avisos[+b.getAttribute('data-aviso')];
      abrirPanelRuta(false);
      mapa.setView(a.latlng, a.feriado ? Math.max(mapa.getZoom(), 12) : Math.max(mapa.getZoom(), 17));
      if (a.capa) abrirCartelDeCapa(a.capa, a.latlng);
      else if (a.feriado) abrirCartel(a.latlng, armarCartelFeriado(a.x, a.t));
    });
  });
  salida.querySelectorAll('[data-lugar]').forEach(function (b) {
    b.addEventListener('click', function () {
      var l = r.lugares[+b.getAttribute('data-lugar')].l;
      abrirPanelRuta(false);
      mapa.setView(l.getLatLng(), Math.max(mapa.getZoom(), 16));
      abrirCartelLugar(l);
    });
  });
  salida.querySelectorAll('[data-curva]').forEach(function (b) {   // v108
    b.addEventListener('click', function () {
      var i = +b.getAttribute('data-curva'), c = r.curvas[i];
      abrirPanelRuta(false);
      mapa.setView(c.latlng, Math.max(mapa.getZoom(), 15));
      abrirCartelCurva(i);
    });
  });
  salida.querySelectorAll('[data-tren]').forEach(function (b) {   // v105
    b.addEventListener('click', function () {
      var c = r.trenes[+b.getAttribute('data-tren')];
      abrirPanelRuta(false);
      mapa.setView(c.item.latlng, Math.max(mapa.getZoom(), 16));
      abrirCartelTren(c.i);
    });
  });
  salida.querySelectorAll('[data-control]').forEach(function (b) {
    b.addEventListener('click', function () {
      var it = r.controles[+b.getAttribute('data-control')].item;
      abrirPanelRuta(false);
      mapa.setView(it.latlng, Math.max(mapa.getZoom(), 15));
      abrirCartelControl(it);
    });
  });
  if (sinMoverMapa) return;
  var lim = L.latLngBounds([]);
  opciones.forEach(function (o) { lim.extend(L.latLngBounds(o.puntos)); });
  // que la ruta no quede tapada por la tarjeta de abajo (celular) o por el panel de la izquierda (PC)
  if (window.innerWidth <= 600) mapa.fitBounds(lim, { paddingTopLeft: [20, 30], paddingBottomRight: [20, (panelRuta.offsetHeight || 0) + 20] });
  else mapa.fitBounds(lim, { paddingTopLeft: [(panelRuta.offsetWidth || 0) + 30, 30], paddingBottomRight: [30, 30] });
}

// "6 vueltas · 69% por red de tránsito pesado · 0,5 km por calles chicas"
function resumenFacilidad(o) {
  var partes = [o.vueltas + (o.vueltas === 1 ? ' vuelta' : ' vueltas')];
  if (o.kmZonaConRed > 0.5) partes.push(Math.round(100 * o.kmEnRed / o.kmZonaConRed) + '% por red de tránsito pesado');
  if (o.kmChicas != null) partes.push(o.kmChicas < 0.05 ? 'sin calles chicas' : numero(o.kmChicas, 1) + ' km por calles chicas');
  if (o.kmTierra >= 0.1) partes.push(numero(o.kmTierra, 1) + ' km de tierra o ripio');
  return esc(partes.join(' · '));
}

// ===== v124: GASOIL ESTIMADO DEL VIAJE y COMPARTIR EL VIAJE =====
// Gasoil: km del camino × lo que gasta el camión (se elige en la misma tarjeta; por defecto 35 L cada 100 km) × el precio
// típico del gasoil común (la mediana de las estaciones del camino con precio de hace 60 días o menos; si hay pocas, la
// de todo el país; lista oficial de la Secretaría de Energía). Es una cuenta aproximada: lo dice ("unos").
var CLAVE_CONSUMO = 'mapa-camiones:consumo';
var CONSUMOS = [20, 22, 25, 28, 30, 32, 35, 38, 40, 45, 50, 55];
var consumoCamion = +leerGuardado(CLAVE_CONSUMO) || 35;
function precioGasoilTipico(r) {
  function mediana(a) { a.sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor(a.length / 2)] : null; }
  var enRuta = [];
  ((r && r.lugares) || []).forEach(function (x) {
    var pr = precioDe(x.l.feature.properties);
    if (pr && pr.g2 && diasDesde(pr.fecha) <= 60) enRuta.push(pr.g2);
  });
  if (enRuta.length >= 3) return mediana(enRuta);
  if (!precios.listo) return null;
  if (precios.tipico === undefined) {
    var todos = [];
    Object.keys(precios.porOsm).forEach(function (k) { var x = precios.porOsm[k]; if (x.g2 && diasDesde(x.fecha) <= 60) todos.push(x.g2); });
    precios.tipico = todos.length >= 20 ? mediana(todos) : null;
  }
  return precios.tipico;
}
function htmlExtrasViaje(r) {
  var gas = '';
  if (r && r.km > 5) {
    var litros = r.km * consumoCamion / 100, precio = precioGasoilTipico(r);
    gas = '<span class="ruta-gasoil">⛽ Gasoil: unos <b>' + numero(litros < 20 ? litros : Math.round(litros / 5) * 5, 0) + ' L</b>' +
      (precio ? ' · <b>' + pesos(Math.round(litros * precio / 1000) * 1000) + '</b>' : '') +
      '<select id="consumo-camion" aria-label="Cuánto gasta tu camión">' + CONSUMOS.map(function (n) {
        return '<option value="' + n + '"' + (n === consumoCamion ? ' selected' : '') + '>gasta ' + n + ' L cada 100 km</option>';
      }).join('') + '</select></span>';
  }
  return '<div class="ruta-extras">' + gas +
         '<button type="button" id="guardar-destino" class="ruta-compartir">' +
         (ruta.hasta && favoritoEn(ruta.hasta.latlng) ? '⭐ Guardado' : '☆ Guardar') + '</button>' +   // v126
         '<button type="button" id="compartir-viaje" class="ruta-compartir">📤 Compartir</button></div>';
}
// Arma un mensaje ("Voy a Tandil, llego a eso de las 01:25. Estoy acá: <link>") y abre el menú de compartir del teléfono
// (WhatsApp, mensaje...). Lo manda el chofer a quien él elija; la página no manda nada sola.
function compartirViaje() {
  var r = nav.activo ? nav.r : ruta.linea, pos = (nav.activo && nav.ultimaPos) || ubicacion.ultima, partes = [];
  var destino = ruta.hasta && ruta.hasta.nombre;
  if (r && destino) {
    var totalM = nav.activo && nav.acum ? nav.acum[nav.acum.length - 1] : r.km * 1000;
    var faltaM = nav.activo ? Math.max(0, totalM - (nav.recorrido || 0)) : totalM;
    var llega = new Date(horaSalida() + (r.segundos || 0) * faltaM / (totalM || 1) * 1000);
    var hora = ('0' + llega.getHours()).slice(-2) + ':' + ('0' + llega.getMinutes()).slice(-2);
    var otroDia = llega.toDateString() !== new Date().toDateString()
      ? ' del ' + ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][llega.getDay()] : '';
    partes.push('🚛 Voy a ' + destino + '. ' + (nav.activo ? 'Me faltan ' + textoDistancia(faltaM) : 'Son ' + textoDistancia(faltaM) + (ruta.saleEn && ruta.saleEn > Date.now() ? ' (salgo ' + horaViaje(new Date(ruta.saleEn)) + ')' : ' (salgo ahora)')) +
                ': llego a eso de las ' + hora + otroDia + '.');
  }
  if (pos) {
    var ll = L.latLng(pos);
    partes.push('Estoy acá: https://www.google.com/maps?q=' + ll.lat.toFixed(5) + ',' + ll.lng.toFixed(5));
  }
  if (!partes.length) { mostrarMensaje('Todavía no sé dónde estás: tocá el botón de ubicación (abajo a la derecha).'); ocultarMensajeLuego(5000); return; }
  var texto = partes.join('\n');
  if (navigator.share) navigator.share({ text: texto }).catch(function () { /* lo cerró sin mandar */ });
  else window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
}

function duracion(seg) {
  var min = Math.round(seg / 60);
  if (min < 60) return min + ' min';
  return Math.floor(min / 60) + ' h ' + ('0' + (min % 60)).slice(-2) + ' min';
}

// --- Red de tránsito pesado (calles marcadas para camiones) ---
// Se dibuja en verde y se usa para elegir el camino más fácil.
var redPesada = { grupo: null, grilla: null, zonas: [], km: 0 };

function agregarRedPesada(r) {
  if (!r.red || !r.red.features.length) return;
  var features = r.red.features;
  if (r.zona.limites) redPesada.zonas.push(L.latLngBounds(r.zona.limites));
  redPesada.km += r.zona.red_km || 0;
  if (!redPesada.grupo) {
    redPesada.grupo = { lineas: [] };   // lo que se dibuja (en verde, abajo de todo: capa 'red-pesada')
    redPesada.grilla = {};
    redPesada.cerca = function (ll, metrosMax) {   // ll = [lat, lng]
      var p = [ll[1] * RED_KX, ll[0] * RED_KY], gx = Math.floor(p[0] / RED_C), gy = Math.floor(p[1] / RED_C);
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
        var s = redPesada.grilla[(gx + dx) + ',' + (gy + dy)];
        if (!s) continue;
        for (var k = 0; k < s.length; k++) {
          var a = s[k][0], b = s[k][1], vx = b[0] - a[0], vy = b[1] - a[1];
          var t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
          if (Math.hypot(a[0] + t * vx - p[0], a[1] + t * vy - p[1]) < metrosMax) return true;
        }
      }
      return false;
    };
  }
  // Todos los tramos de la zona como UNA sola línea de muchas partes: con miles de líneas sueltas
  // el mapa tardaba bastante más en redibujarse en cada zoom (la red no se toca, así que da igual)
  var partes = [];
  features.forEach(function (f) {
    var g = f.geometry;
    if (g.type === 'LineString') partes.push(g.coordinates);
    else if (g.type === 'MultiLineString') partes = partes.concat(g.coordinates);
  });
  redPesada.grupo.lineas.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: partes } });
  ponerDatos('red', redPesada.grupo.lineas);
  // grilla de 50 m para buscar rápido si un punto está sobre la red
  var grilla = redPesada.grilla;
  features.forEach(function (f) {
    var c = f.geometry.coordinates;
    for (var i = 1; i < c.length; i++) {
      var a = [c[i - 1][0] * RED_KX, c[i - 1][1] * RED_KY], b = [c[i][0] * RED_KX, c[i][1] * RED_KY];
      for (var gx = Math.floor(Math.min(a[0], b[0]) / RED_C); gx <= Math.floor(Math.max(a[0], b[0]) / RED_C); gx++) {
        for (var gy = Math.floor(Math.min(a[1], b[1]) / RED_C); gy <= Math.floor(Math.max(a[1], b[1]) / RED_C); gy++) {
          (grilla[gx + ',' + gy] = grilla[gx + ',' + gy] || []).push([a, b]);
        }
      }
    }
  });
}
var RED_C = 50, RED_KX = 111320 * Math.cos(-35 * Math.PI / 180), RED_KY = 110540;

// --- Revisar la ruta contra nuestros datos ---
// Puntos (pasos bajos, alturas puntuales, reportes): a menos de 20 m de la ruta.
// Líneas rojas o amarillas: que la ruta vaya por encima al menos 30 m (no solo que las cruce).
function revisarRuta(puntosRuta, pasos) {
  // nombres de calles por las que va la ruta (para saber si va POR DEBAJO de un puente o por arriba)
  var textoPasos = normalizarCalle((pasos || []).map(function (p) {
    return p.texto + (p.calle ? ' | ' + p.calle : '') + (p.cartel && p.cartel.rutas && p.cartel.rutas.length ? ' | ' + p.cartel.rutas.join(' ') : '');   // v124
  }).join(' | '));
  var desde = ruta.desde && ruta.desde.latlng, hasta = ruta.hasta && ruta.hasta.latlng;
  function cercaDeLosExtremos(ll) {
    return (desde && desde.distanceTo(ll) < 30) || (hasta && hasta.distanceTo(ll) < 30);
  }
  var lat0 = puntosRuta[0][0] * Math.PI / 180;
  var kx = Math.cos(lat0) * 111320, ky = 110540;
  function xy(ll) { return [ll[1] * kx, ll[0] * ky]; }
  // Grilla de 50 m con los tramos de la ruta: buscar el tramo más cercano mira solo 9 casilleros
  // (antes se recorría la ruta entera por cada muestra y en rutas largas podía trabar el celular)
  var C = 50, grilla = {};
  for (var i = 1; i < puntosRuta.length; i++) {
    var a0 = xy(puntosRuta[i - 1]), b0 = xy(puntosRuta[i]);
    for (var gx = Math.floor(Math.min(a0[0], b0[0]) / C); gx <= Math.floor(Math.max(a0[0], b0[0]) / C); gx++) {
      for (var gy = Math.floor(Math.min(a0[1], b0[1]) / C); gy <= Math.floor(Math.max(a0[1], b0[1]) / C); gy++) {
        (grilla[gx + ',' + gy] = grilla[gx + ',' + gy] || []).push(i - 1);
      }
    }
  }
  // tramo más cercano de la ruta (hasta ~50 m): { d: metros, i: índice del tramo }
  function distRuta(p) {
    var mejor = { d: Infinity, i: -1 }, gx = Math.floor(p[0] / C), gy = Math.floor(p[1] / C);
    for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
      var lista = grilla[(gx + dx) + ',' + (gy + dy)];
      if (!lista) continue;
      for (var k = 0; k < lista.length; k++) {
        var j = lista[k], a = xy(puntosRuta[j]), b = xy(puntosRuta[j + 1]);
        var vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
        var t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2)) : 0;
        var d = Math.hypot(a[0] + t * vx - p[0], a[1] + t * vy - p[1]);
        if (d < mejor.d) mejor = { d: d, i: j };
      }
    }
    return mejor;
  }
  // rectángulo de la ruta agrandado 40 m (antes era un 2%: en una ruta recta quedaba de pocos metros)
  var caja0 = L.latLngBounds(puntosRuta);
  var caja = L.latLngBounds([caja0.getSouth() - 40 / ky, caja0.getWest() - 40 / kx], [caja0.getNorth() + 40 / ky, caja0.getEast() + 40 / kx]);
  function claveCuadrado(ll) { return 'q' + ll.lat.toFixed(5) + ',' + ll.lng.toFixed(5); }

  var avisos = [];
  function revisarCapa(grupo, esReporte) {
    if (!grupo) return;
    grupo.eachLayer(function (l) {
      var p = l.feature.properties;
      var estado = esReporte ? 'reporte' : evaluar(p).estado;
      if (estado !== 'no' && estado !== 'sin_dato' && estado !== 'reporte') return;
      // reportes aprobados que cierran el paso: cuentan como rojos (se esquivan y castigan la ruta)
      var bloquea = esReporte && /prohibid|peso|cortad|obra|puente|paso bajo/i.test(p.tipo || '');
      var rojo = estado === 'no' || bloquea;
      var color = estado === 'no' ? COLORES.no : estado === 'reporte' ? '#e65100' : COLORES.sin_dato;
      var texto = esReporte ? 'Reporte de un chofer: ' + p.tipo
        : (estado === 'no' ? 'NO PASÁS: ' : 'Verificar: ') + (p.norma ? p.titulo : (p.capa === 'barrera' || p.capa === 'obra' || p.capa === 'corte' ? p.titulo + (p.capa === 'corte' ? ' (en vivo)' : '') : textoValor(p)) + (p.calle ? ' — ' + p.calle : ''));
      // lo que dice la voz durante la navegación
      var voz = esReporte ? 'reporte de un chofer: ' + p.tipo
        : (p.titulo || textoValor(p)).replace(/^./, function (c) { return c.toLowerCase(); }) +
          (p.calle && !p.norma ? (p.capa === 'corte' ? ', ' : ' en ') + p.calle : '') + (estado === 'no' ? '. Tu camión no pasa' : '. Verificá en el lugar');
      // v86: lo que rige solo en un horario (Ruta 307 a Tafí: viernes a domingo de 5 a 23 h) no se esquiva: la otra
      // forma de llegar a Tafí eran 626 km por Cafayate. Queda en rojo en la tarjeta y el chofer decide si espera.
      var esquivar = rojo && !p.horario;
      if (rojo && p.horario) texto += ' (hasta las ' + (horarioDe(p) || {}).hasta + ' h; si no podés esperar, buscá otro camino)';
      function agregar(extra) {
        // v86: una norma que abarca muchos tramos de calle (Ruta 307: 22) es UN solo aviso (con todo lo que hay que esquivar)
        if (p.norma && !extra.posible && l.feature.geometry.type !== 'Polygon') {
          var igual = avisos.filter(function (x) { return x.normaTitulo === p.titulo && !x.posible; })[0];
          if (igual) {
            if (extra.zonas) { igual.zonas = (igual.zonas || []).concat(extra.zonas); igual.zonasClaves = (igual.zonasClaves || []).concat(extra.zonasClaves || []); }
            if (extra.orden < igual.orden) { igual.orden = extra.orden; igual.latlng = extra.latlng; igual.capa = l; }
            return;
          }
          extra.normaTitulo = p.titulo;
        }
        avisos.push(Object.assign({ voz: voz, texto: texto, color: color, rojo: rojo, capa: l, zonas: null, zonasClaves: null }, extra));
      }

      if (l.feature.geometry.type === 'Polygon') {   // zona entera
        if (!caja.intersects(l.getBounds())) return;
        var anillo = l.feature.geometry.coordinates[0];
        var primero = -1, limZ = l.getBounds();
        for (var q = 0; q < puntosRuta.length && primero < 0; q++) {
          var qa = puntosRuta[q], qb = puntosRuta[q + 1];
          if (dentroDeAnillo([qa[1], qa[0]], anillo)) { primero = q; break; }
          if (!qb) continue;
          // v124: también puntos intermedios (cada ~80 m) de los tramos largos que pasan por el rectángulo de la zona
          var nq = Math.ceil(Math.max(Math.abs(qb[0] - qa[0]), Math.abs(qb[1] - qa[1])) / 0.0008);
          if (nq < 2 || nq > 2000) continue;
          if (Math.max(qa[0], qb[0]) < limZ.getSouth() || Math.min(qa[0], qb[0]) > limZ.getNorth() ||
              Math.max(qa[1], qb[1]) < limZ.getWest() || Math.min(qa[1], qb[1]) > limZ.getEast()) continue;
          for (var w = 1; w < nq; w++) {
            if (dentroDeAnillo([qa[1] + (qb[1] - qa[1]) * w / nq, qa[0] + (qb[0] - qa[0]) * w / nq], anillo)) { primero = q; break; }
          }
        }
        if (primero < 0) return;
        var extremoAdentro = [desde, hasta].some(function (x) { return x && dentroDeAnillo([x.lng, x.lat], anillo); });
        var clave = 'zona#' + L.stamp(l);
        agregar({ texto: texto + (extremoAdentro ? (p.largo_desde ? ' (tu salida o llegada está adentro: con tu camión no entrás, buscá dónde dejarlo afuera)' : ' (tu salida o llegada está adentro: necesitás permiso municipal)') : ''),
                  latlng: L.latLng(puntosRuta[primero]), orden: primero,   // donde la ruta ENTRA a la zona
                  clave: clave, zonas: esquivar && !extremoAdentro ? [anillo] : null, zonasClaves: [clave] });
        return;
      }

      if (l.getLatLng) {   // punto
        var ll = l.getLatLng();
        if (!caja.contains(ll)) return;
        var cerca = distRuta(xy([ll.lat, ll.lng]));
        // una barrera (pilotes, portón) cuenta solo si está SOBRE la ruta: si está en la calle de al lado,
        // a pocos metros de la esquina, no molesta (y esquivarla cerraría la esquina)
        var esBarrera = p.capa === 'barrera';
        if (cerca.d > (esBarrera ? 4 : 20)) return;
        var claveP = (p.osm || '') + '@' + ll.lat.toFixed(5) + ',' + ll.lng.toFixed(5);
        // Paso bajo: si en las indicaciones no aparece la calle de abajo, lo más probable es que la ruta vaya
        // por el puente de arriba. Si es amarillo no se avisa (si no, cada autopista avisaría decenas);
        // si es ROJO se avisa igual como "posible", pero no se esquiva (esquivarlo cerraría el puente).
        // Lo mismo con un punto de altura / peso cargado en una calle que la ruta cruza por arriba o por al lado.
        if (!esReporte && p.calle && !esBarrera && p.capa !== 'corte' && textoPasos &&
            (/debajo/i.test(p.detalle || '') || /^(altura|peso|largo|prohibido|verificar|verificar_autopista)$/.test(p.capa)) &&
            textoPasos.indexOf(normalizarCalle(p.calle)) === -1) {
          if (!rojo) return;
          // no cuenta como rojo (no dispara el "CUIDADO" ni descarta la ruta): es un aviso para mirar
          var deAltura = p.capa === 'altura' || /debajo/i.test(p.detalle || '');
          agregar({ texto: 'Posible: ' + texto + (deAltura ? ' (si la ruta pasa por abajo)' : ' (si vas por esa calle)'),
                    rojo: false, posible: true,
                    voz: deAltura ? 'posible paso bajo de ' + textoValor(p).replace(/^Altura máxima( \(paso bajo\))? /i, '') +
                                    ' en ' + p.calle + ', si pasás por abajo'
                                  : voz.replace(/\. Tu camión no pasa$/, '') + ', si vas por esa calle',
                    latlng: ll, orden: cerca.i, clave: claveP });
          return;
        }
        var cl = claveCuadrado(ll);
        agregar({ latlng: ll, orden: cerca.i, clave: claveP,
                  zonas: esquivar && !cercaDeLosExtremos(ll) ? [cuadrado(ll, esBarrera ? 4 : 12)] : null, zonasClaves: [cl] });
        return;
      }

      // línea: medir cuánto de la línea va POR la ruta (no solo cruzarla)
      if (!caja.intersects(l.getBounds())) return;
      var partes = l.getLatLngs();
      if (partes.length && !Array.isArray(partes[0])) partes = [partes];
      // muestras cada 5 m a lo largo de la línea; cada una cerca de la ruta suma 5 m "por encima".
      // Cruzarla en una esquina da ~20 m; ir por ella, mucho más.
      var encima = 0, largoTotal = 0, ordenMin = Infinity, zonas = [], claves = [], ultimo = null;
      var posMin = Infinity, posMax = -Infinity;   // dónde de la línea están las partes pegadas a la ruta (metros)
      var dPrimera = null, dUltima = null;          // distancia a la ruta de la primera y la última muestra de la línea
      partes.forEach(function (linea) {
        for (var k = 1; k < linea.length; k++) {
          var a = xy([linea[k - 1].lat, linea[k - 1].lng]), b = xy([linea[k].lat, linea[k].lng]);
          var largo = Math.hypot(b[0] - a[0], b[1] - a[1]);
          var n = Math.max(1, Math.round(largo / 5));
          for (var m = 0; m < n; m++) {
            var mq = [a[0] + (b[0] - a[0]) * (m + 0.5) / n, a[1] + (b[1] - a[1]) * (m + 0.5) / n];
            var dq = distRuta(mq);
            if (dPrimera == null) dPrimera = dq.d;
            dUltima = dq.d;
            if (dq.d > 10) continue;
            var pos = largoTotal + largo * (m + 0.5) / n;
            if (pos < posMin) posMin = pos;
            if (pos > posMax) posMax = pos;
            encima += largo / n;
            if (dq.i < ordenMin) ordenMin = dq.i;
            var llq = L.latLng(mq[1] / ky, mq[0] / kx);
            // un cuadradito cada ~20 m de la parte que la ruta usa
            if (esquivar && (!ultimo || ultimo.distanceTo(llq) >= 20) && !cercaDeLosExtremos(llq)) {
              zonas.push(cuadrado(llq, 12)); claves.push(claveCuadrado(llq)); ultimo = llq;
            }
          }
          largoTotal += largo;
        }
      });
      // tramos cortos (por ejemplo, el pedacito de calle bajo un puente): alcanza con el 80% de su largo
      if (encima < Math.min(40, Math.max(8, 0.8 * largoTotal))) return;
      // v85: una bajada o calle que SALE de la ruta (caso real: bajada a Funes de la autopista Rosario–Córdoba, prohibida
      // para camiones): queda pegada a la ruta solo en su punta, unos metros, y la línea sigue lejos. Si además la ruta no
      // tiene ninguna indicación ahí (para tomarla habría que doblar o salir), la ruta sigue de largo: "posible", no rojo.
      var soloLaPunta = posMax - posMin < 120 && (posMin < 30 || posMax > largoTotal - 30) && largoTotal > 2.5 * encima;
      // o se va abriendo de a poco: pegada a la ruta en una punta y separada en la otra (las bajadas de autopista)
      var seAbre = (dPrimera <= 5 && dUltima >= 10) || (dUltima <= 5 && dPrimera >= 10);
      // v86: en las normas locales "calle" es una descripción ("Ruta Provincial 307, entre Santa Lucía y..."): para
      // comparar con las indicaciones se usa el nombre de la calle en el mapa ("nombre"); sin nombre, no se descarta nada
      var nombreCalle = p.norma ? p.nombre : p.calle;
      var nombreEnRuta = nombreCalle && textoPasos && textoPasos.indexOf(normalizarCalle(nombreCalle)) !== -1;
      if ((soloLaPunta || seAbre) && !nombreEnRuta && rojo && !esReporte && p.capa !== 'corte') {
        var llR = L.latLng(puntosRuta[ordenMin]);
        var hayIndicacion = (pasos || []).some(function (ps) {
          return ps.ini != null && puntosRuta[ps.ini] && llR.distanceTo(puntosRuta[ps.ini]) < 250;
        });
        if (!hayIndicacion) {
          agregar({ texto: 'Posible: ' + texto + ' (si salís por ahí; la ruta sigue de largo)', rojo: false,
                    posible: true, voz: voz.replace(/\. Tu camión no pasa$/, '') + ', si vas por esa calle',   // (frase grabada que ya existe)
                    latlng: llR, orden: ordenMin, clave: (p.osm || '') + '#' + L.stamp(l) });
          return;
        }
      }
      // Calle paralela pegada (ej.: el Paseo del Bajo al lado de Alicia Moreau de Justo, o una colectora): si la
      // calle restringida tiene nombre y ese nombre no aparece en NINGUNA indicación de la ruta, lo más probable es
      // que la ruta vaya por la de al lado. Si es rojo se avisa como "posible" (sin esquivarlo); si no, nada.
      if (!esReporte && p.capa !== 'corte' && nombreCalle && textoPasos && !/^(Entre|Calle|Avenida)$/i.test(nombreCalle) &&
          textoPasos.indexOf(normalizarCalle(nombreCalle)) === -1) {
        if (!rojo) return;
        agregar({ texto: 'Posible: ' + texto + ' (si vas por esa calle; la ruta parece ir por una paralela)', rojo: false,
                  posible: true, voz: voz.replace(/\. Tu camión no pasa$/, '') + ', si vas por esa calle',
                  latlng: L.latLng(puntosRuta[ordenMin]), orden: ordenMin, clave: (p.osm || '') + '#' + L.stamp(l) });
        return;
      }
      agregar({ latlng: L.latLng(puntosRuta[ordenMin]), orden: ordenMin,   // donde la ruta EMPIEZA a usarla
                clave: (p.osm || '') + '#' + L.stamp(l), zonas: esquivar ? zonas : null, zonasClaves: esquivar ? claves : null });
    });
  }
  CAPAS.forEach(function (c) {
    if (c.id === 'sin_salida') return;   // la ruta no entra a una calle sin salida salvo que sea el destino
    revisarCapa(grupos[c.id], false);
  });
  // v87: los servicios de rutas nunca mandan POR una calle sin salida (no lleva a ningún lado), pero si el destino está
  // en una, la ruta entra. Se avisa si una punta sin salida queda pegada a la ruta en los últimos 400 m.
  if (grupos.sin_salida && puntosRuta.length > 1) {
    var nR = puntosRuta.length, finR = L.latLng(puntosRuta[nR - 1]), desdeI = nR - 1, acumF = 0, mejorSS = null;
    while (desdeI > 0 && acumF < 400) { acumF += L.latLng(puntosRuta[desdeI]).distanceTo(puntosRuta[desdeI - 1]); desdeI--; }
    grupos.sin_salida.eachLayer(function (l) {
      if (!l.getLatLng) return;
      var ll = l.getLatLng();
      if (finR.distanceTo(ll) > 450) return;
      var dr = distRuta(xy([ll.lat, ll.lng]));
      if (dr.d < 30 && dr.i >= desdeI && (!mejorSS || dr.d < mejorSS.d)) mejorSS = { d: dr.d, i: dr.i, l: l };
    });
    if (mejorSS) avisos.push({ texto: 'Tu destino está en una calle sin salida: fijate si tenés lugar para dar la vuelta',
                               voz: 'tu destino está en una calle sin salida. Verificá en el lugar', color: '#1f5fbf', rojo: false,
                               capa: mejorSS.l, latlng: mejorSS.l.getLatLng(), orden: mejorSS.i,
                               clave: 'sinsalida#' + L.stamp(mejorSS.l), zonas: null, zonasClaves: null });
  }
  revisarCapa(grupoReportes, true);
  // v88: caminos de tierra o ripio (no es rojo: con lluvia un camión cargado se puede quedar)
  tramosDeTierra(puntosRuta).forEach(function (x) {
    if (x.m < 300) return;
    var largo = x.m < 1000 ? Math.round(x.m / 100) * 100 + ' m' : numero(x.m / 1000, 1) + ' km';
    avisos.push({ texto: 'Camino de tierra o ripio: ' + largo + ' (si llovió, puede estar intransitable)',
                  voz: 'camino de tierra. Si llovió, verificá', color: '#a0662b', rojo: false, capa: null,
                  latlng: L.latLng(puntosRuta[x.i0]), orden: x.i0, clave: 'tierra#' + x.i0, zonas: null, zonasClaves: null });
  });
  // primero lo que no pasás; después en el orden en que aparecen sobre la ruta
  avisos.sort(function (a, b) { return (a.rojo ? 0 : 1) - (b.rojo ? 0 : 1) || a.orden - b.orden; });
  return avisos;
}

// ¿El punto [lng, lat] está dentro del anillo [[lng, lat], ...]? (regla par-impar)
function dentroDeAnillo(pt, anillo) {
  var x = pt[0], y = pt[1], dentro = false;
  for (var i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    var xi = anillo[i][0], yi = anillo[i][1], xj = anillo[j][0], yj = anillo[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function normalizarCalle(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(avenida|av\.?|calle|pasaje|boulevard|bv\.?|autopista|intendente|int\.?|coronel|cnel\.?|general|gral\.?|doctor|dr\.?|presidente|pres\.?|ingeniero|ing\.?|teniente|tte\.?|almirante|alte\.?)\s+/g, '')
    .replace(/\s+/g, ' ').trim();
}

// ===== 10. Utilidades =====
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function numero(n, maxDecimales, minDecimales) {
  return Number(n).toLocaleString('es-AR', {
    minimumFractionDigits: minDecimales == null ? maxDecimales : minDecimales,
    maximumFractionDigits: maxDecimales
  });
}
function metros(n) { return numero(n, 2) + ' m'; }
function toneladas(n) { return numero(n, 1, 0) + ' t'; }

function fecha(iso) {
  var p = String(iso || '').split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
}

// v125: cada cartel tiene su número; "ocultar a los N segundos" esconde solo ESE cartel (antes borraba cualquier otro
// que hubiera aparecido en el medio, por ejemplo "No pude cargar...")
var mensajeTurno = 0;
function ocultarMensajeLuego(ms) {
  var turno = mensajeTurno;
  setTimeout(function () { if (turno === mensajeTurno) ocultarMensaje(); }, ms);
}
function mostrarMensaje(texto, esError) {
  var m = document.getElementById('mensaje');
  mensajeTurno++;
  m.textContent = texto;
  m.className = 'mensaje' + (esError ? ' error' : '');
  m.hidden = false;
}
function ocultarMensaje() { document.getElementById('mensaje').hidden = true; }

// Guardar en el teléfono (si el navegador no deja, la página igual funciona mientras esté abierta)
function leerGuardado(clave) {
  try { return JSON.parse(localStorage.getItem(clave)); } catch (e) { return null; }
}
function guardar(clave, valor) {
  try { localStorage.setItem(clave, JSON.stringify(valor)); } catch (e) { /* sin guardar */ }
}

// ===== 12. Navegación por voz ("Manejar con voz") =====
// Sigue al GPS sobre la ruta elegida, muestra la próxima indicación arriba y la dice en voz alta.
// Avisa los pasos bajos / reportes que vienen, recalcula si te salís y mantiene la pantalla prendida.
var nav = {
  activo: false, r: null, acum: [], idx: 0, maniobras: [], avisos: [], dichos: {},
  fuera: 0, ultimoRecalculo: 0, recalculando: false, wake: null, voz: true, ultimaPos: null
};
var NAV = {
  FUERA_DE_RUTA_M: 60,      // más lejos que esto de la ruta = te saliste
  PEGAR_M: 30,              // v94: hasta esto de la ruta, el camión se dibuja sobre la línea azul
  FUERA_VECES: 3,           // ...durante 3 posiciones seguidas
  RECALCULO_CADA_S: 30,
  PRIMER_AVISO_M: 600, ULTIMO_AVISO_M: 80, AVISO_PELIGRO_M: 400, LLEGADA_M: 35
};

try { nav.voz = leerGuardado('mapa-camiones:voz') !== false; } catch (e) { /* sin guardar */ }
// "Rumbo arriba": al manejar, el mapa gira para que lo de adelante quede arriba (como los GPS)
// v67: "rumbo2" = de nuevo girando hacia donde vas para todos (como Google Maps); el botón 🧭 lo cambia
nav.rumbo = PUEDE_GIRAR && leerGuardado('mapa-camiones:rumbo2') !== false;

// Hacia dónde va la ruta en este punto (grados desde el norte), mirando ~40 m hacia adelante
function rumboEnRuta(u) {
  // desde donde estás sobre la ruta (no desde el principio del tramo: justo en una esquina miraba para atrás)
  var a = puntoEnRuta(u.recorrido != null ? u.recorrido : nav.acum[u.idx]), b = puntoEnRuta((u.recorrido != null ? u.recorrido : nav.acum[u.idx]) + 40);
  return Math.atan2((b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), b.lat - a.lat) * 180 / Math.PI;
}
// El punto de la ruta a tantos metros de la salida
function puntoEnRuta(m) {
  var pts = nav.r.puntos, ac = nav.acum, i = 1, fin = pts.length - 1;
  if (m <= 0) return L.latLng(pts[0]);
  // v124: por mitades (se llama varias veces por cuadro; antes recorría la ruta desde el principio: lento al final del viaje)
  while (i < fin) { var mit = (i + fin) >> 1; if (ac[mit] < m) i = mit + 1; else fin = mit; }
  var t = Math.max(0, Math.min(1, (m - ac[i - 1]) / ((ac[i] - ac[i - 1]) || 1)));
  return L.latLng(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t);
}
function cambiarRumbo(prender) {
  nav.rumbo = PUEDE_GIRAR && prender;
  guardar('mapa-camiones:rumbo2', nav.rumbo);
  ponerRumboBoton();
  if (!nav.rumbo) girarA(0);
  else if (nav.activo && nav.ultimaPos) { nav.ultimoRumbo = null; seguirNavegacion(nav.ultimaPos); }
  mostrarMensaje(nav.rumbo ? 'El mapa gira hacia donde vas.' : 'Norte arriba: el mapa queda fijo.');
  ocultarMensajeLuego(2500);
}
function ponerRumboBoton() {
  var b = document.getElementById('nav-rumbo');
  if (!b) return;
  b.hidden = !PUEDE_GIRAR;
  b.classList.toggle('apagado', !nav.rumbo);
  b.setAttribute('aria-label', nav.rumbo ? 'Poner el norte arriba' : 'Que el mapa gire hacia donde vas');
  b.title = nav.rumbo ? 'El mapa gira hacia donde vas (tocá para norte arriba)' : 'Norte arriba (tocá para que gire hacia donde vas)';
}

// Voz. El 19/11/2026 el chofer probó dos veces en la calle y no habló nada. Cuidados:
// - "cancel()" seguido enseguida de "speak()" a veces se traga la frase nueva (Chrome en Android): si había algo
//   hablando, se corta y la frase nueva sale 150 ms después; si no había nada, no se llama a cancel().
// - la frase se guarda en una variable (si no, el navegador puede tirarla antes de decirla y no suena).
// - si quedó en pausa (la app estuvo en segundo plano), se reanuda.
// - PLAN B: hay teléfonos que se quedan callados si se les pide una voz o un idioma que no tienen bien instalado.
//   Si la primera frase no empieza en 3 s, se repite SIN elegir voz (la del teléfono) y, si así anda, queda
//   recordado ("mapa-camiones:voz-modo"). Si tampoco, se avisa en pantalla qué revisar.
// - Algunos navegadores no tienen voz (el que se abre dentro de WhatsApp o Facebook): se avisa que abra en Chrome.
// - Botón "Probar la voz" (en Qué mostrar): habla y dice en pantalla qué pasó (para saber qué falla).
var voz = { frases: [], probada: false, avisada: false, modo: leerGuardado('mapa-camiones:voz-modo') || 'elegida' };
if (window.speechSynthesis) {
  try {
    window.speechSynthesis.getVoices();   // en Android la lista llega después: se pide al abrir
    window.speechSynthesis.addEventListener('voiceschanged', function () { window.speechSynthesis.getVoices(); });
  } catch (e) { /* nada */ }
}
function hayVoz() { return !!(window.speechSynthesis && window.SpeechSynthesisUtterance); }
// ¿la página se abrió dentro de otra app (WhatsApp, Facebook, Instagram...)? Esos navegadores no hablan
function navegadorDeApp() { return /; wv\)|FBAN|FBAV|Instagram|WhatsApp|Line\//i.test(navigator.userAgent || ''); }
function vocesDelTelefono() {
  try { return window.speechSynthesis.getVoices() || []; } catch (e) { return []; }
}
function vozEnEspanol() {
  var voces = vocesDelTelefono();
  return voces.filter(function (x) { return /^es(-|_)(AR|419|US|MX)/i.test(x.lang); })[0] ||
         voces.filter(function (x) { return /^es/i.test(x.lang); })[0] || null;
}
function textoSinVoz() {
  return 'Este navegador no puede hablar' + (navegadorDeApp() ? ' (se abrió dentro de otra app, como WhatsApp)' : '') +
         '. Abrí el mapa en Chrome: tocá ⋮ arriba a la derecha → "Abrir en Chrome".';
}
function avisarVozFalla(motivo) {
  if (voz.avisada || !nav.activo) return;
  voz.avisada = true;
  mostrarMensaje(hayVoz()
    ? '🔇 El teléfono no está hablando' + (motivo ? ' (' + motivo + ')' : '') + '. Subí el volumen "multimedia" y ' +
      'revisá que tenga la voz en español (Ajustes → Texto a voz). Las indicaciones siguen en el cartel verde.'
    : '🔇 ' + textoSinVoz() + ' Las indicaciones siguen en el cartel verde.', true);
  ocultarMensajeLuego(15000);
}
// Arma una frase según el modo: 'elegida' = una voz en español del teléfono; 'telefono' = la que el teléfono use
function armarFrase(texto, modo) {
  var u = new SpeechSynthesisUtterance(texto);
  if (modo === 'elegida') {
    u.lang = 'es-AR';
    var v = vozEnEspanol();
    if (v) { u.voice = v; u.lang = v.lang; }
  }
  u.rate = 1;
  u.volume = 1;
  voz.frases.push(u);
  if (voz.frases.length > 8) voz.frases.shift();
  return u;
}
// Dice una frase. alFin(ok, detalle) se llama una vez: ok = empezó a hablar.
function decirFrase(texto, urgente, alFin) {
  var s = window.speechSynthesis, listo = false;
  function fin(ok, detalle) { if (!listo) { listo = true; if (alFin) alFin(ok, detalle); } }
  function intentar(modo, esReintento) {
    var u = armarFrase(texto, modo), empezo = false;
    u.onstart = function () {
      empezo = true;
      voz.probada = true;
      if (esReintento && voz.modo !== modo) { voz.modo = modo; guardar('mapa-camiones:voz-modo', modo); }   // así anda
      fin(true, modo);
    };
    u.onend = function () { if (!empezo) { empezo = true; voz.probada = true; fin(true, modo); } };
    u.onerror = function (ev) {
      var err = ev && ev.error;
      if (err === 'interrupted' || err === 'canceled') return;   // la cortó otra frase: normal
      if (!esReintento && modo === 'elegida') { intentar('telefono', true); return; }
      fin(false, err === 'not-allowed' ? 'el navegador no lo dejó' : err);
    };
    // no empezó en 3 s: plan B (sin elegir voz). Si tampoco, falla.
    setTimeout(function () {
      if (empezo || listo) return;
      if (!esReintento && modo === 'elegida' && !voz.probada) { try { s.cancel(); } catch (e) { /* nada */ } intentar('telefono', true); }
      else if (!voz.probada) fin(false, null);
    }, 3000);
    try {
      var ocupado = s.speaking || s.pending;
      if (urgente && ocupado) s.cancel();
      if (s.paused) s.resume();
      if (urgente && ocupado) setTimeout(function () { s.speak(u); }, 150); else s.speak(u);
    } catch (e) { fin(false, e.message); }
  }
  intentar(voz.modo, voz.modo !== 'elegida');
}
// Indicaciones de los servicios de ruta: vienen "de usted" y con palabras de España ("Gire a la izquierda").
// Se pasan a como se habla acá ("Doblá a la izquierda"). Se respeta la mayúscula inicial.
// (las palabras se buscan enteras: antes y después no puede haber una letra, también con acento)
var A_CASTELLANO = [
  ['gire bruscamente', 'doblá cerrado'],
  ['gire ligeramente', 'doblá levemente'],
  ['gire', 'doblá'],
  ['continúe', 'seguí'],
  ['siga', 'seguí'],
  ['manténgase', 'mantenete'],
  ['mantenga', 'mantenete'],
  ['tome', 'tomá'],
  ['entre en', 'entrá en'],
  ['salga', 'salí'],
  ['diríjase', 'andá'],
  ['conduzca', 'andá'],
  ['incorpórese', 'incorporate'],
  ['haga un cambio de sentido', 'pegá la vuelta'],
  ['cambie de sentido', 'pegá la vuelta'],   // v111: TomTom ("Ahora, cambie de sentido en Ruta Provincial 2")
  ['dé vuelta en U', 'pegá la vuelta'],
  ['vire', 'doblá'],
  ['haga', 'hacé'],
  ['dé la vuelta', 'pegá la vuelta'],
  ['su destino', 'tu destino'],
  ['ha llegado', 'llegaste']
].map(function (r) { return [new RegExp('(^|[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ])(' + r[0] + ')(?![A-Za-zÁÉÍÓÚÜÑáéíóúüñ])', 'gi'), r[1]]; });
function aCastellano(texto) {
  var t = String(texto || '');
  A_CASTELLANO.forEach(function (r) {
    t = t.replace(r[0], function (todo, antes, m) {
      return antes + (m.charAt(0) !== m.charAt(0).toLowerCase() ? r[1].charAt(0).toUpperCase() + r[1].slice(1) : r[1]);
    });
  });
  return t;
}
// Para la voz: abreviaturas y unidades dichas enteras ("6 t" → "6 toneladas", "4,10 m" → "4 coma 10 metros")
function paraDecir(texto) {
  return String(texto)
    // códigos de caminos rurales ("Camino viejo a Miramar/045-01. Seguí en 045-01."): no se leen
    .replace(/\s*Seguí en \d{3}-\d{2}\.?/g, '')
    .replace(/\s*\/\s*\d{3}-\d{2}\b/g, '')
    .replace(/\s*\/\s*/g, ' o ')
    .replace(/\bAv(da)?\.\s*/g, 'Avenida ')
    .replace(/\bRN ?(\d+)/g, 'ruta nacional $1')
    .replace(/\bRP ?(\d+)/g, 'ruta provincial $1')
    .replace(/(\d) ?km\b/g, '$1 kilómetros')
    .replace(/(\d) ?t\b/g, '$1 toneladas')
    .replace(/(\d) ?m\b/g, '$1 metros')
    .replace(/(\d+),(\d+)/g, '$1 coma $2')
    .replace(/\s+/g, ' ');
}
// ===== Voz grabada (20/11/2026) =====
// En el iPhone con el silencio puesto, Safari NO deja sonar la voz del teléfono (speechSynthesis), pero sí los
// sonidos comunes (por eso se escuchaba el pitido y no las indicaciones). La "voz grabada" son frases cortas
// grabadas de antemano (voz/*.wav, scripts/grabar_voz.ps1) que se encadenan: "En 300 metros" + "doblá a la
// derecha". No dice nombres de calles (están en el cartel verde). En el iPhone es la voz por defecto.
// Se usa SIEMPRE el mismo reproductor: el iPhone solo deja sonar sin tocar la pantalla a un reproductor que ya
// sonó una vez después de un toque (el pitido de "▶ Ir" o de "Probar la voz").
var ES_IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
voz.motor = leerGuardado('mapa-camiones:voz-motor') || (ES_IPHONE ? 'grabada' : 'telefono');
var grabada = { el: null, cola: [], sonando: false, bajadas: false, enMemoria: {}, sinMemoria: false, actual: null, guardia: 0 };
// v108: qué voz grabada (pedido del chofer: "la quiero más natural"): Elena o Tomás (voces argentinas de Microsoft, mp3 en
// voz/elena/ y voz/tomas/, scripts/grabar_voz_edge.py) o Daniela (la de antes, Piper, wav en voz/)
var VOCES_GRABADAS = { elena: 'Elena', tomas: 'Tomás', daniela: 'Daniela' };
voz.grabada = leerGuardado('mapa-camiones:voz-grabada');
if (!VOCES_GRABADAS[voz.grabada]) voz.grabada = 'elena';
// v129: las frases que se volvieron a grabar llevan un número en la dirección: así el teléfono baja la nueva (las
// frases quedan guardadas "para siempre" y, si no, seguiría sonando la vieja). Al regrabar otra, sumarla acá.
var FRASES_REGRABADAS = { prueba: 2 };   // 25/11/2026: "Soy la voz de Buena Ruta"
function urlClip(k) {
  var u = voz.grabada === 'daniela' ? 'voz/' + k + '.wav' : 'voz/' + voz.grabada + '/' + k + '.mp3';
  return FRASES_REGRABADAS[k] ? u + '?v=' + FRASES_REGRABADAS[k] : u;
}
function reproductor() {
  if (!grabada.el) {
    grabada.el = new Audio();
    grabada.el.preload = 'auto';
    grabada.el.addEventListener('ended', siguienteGrabada);
    grabada.el.addEventListener('error', function () {
      // v124: si falló una frase tomada de la memoria, se prueba de nuevo con la dirección (y no se usa más la memoria)
      if (grabada.el.src.indexOf('blob:') === 0) {
        if (grabada.sinMemoria) return;   // ya lo está reintentando el otro aviso de error (play)
        grabada.sinMemoria = true;
        if (grabada.actual) grabada.cola.unshift(grabada.actual);
      }
      setTimeout(siguienteGrabada, 50);
    });
  }
  return grabada.el;
}
function siguienteGrabada() {
  clearTimeout(grabada.guardia);
  var url = grabada.cola.shift();
  if (!url) { grabada.sonando = false; return; }
  grabada.sonando = true;
  // v124: si el iPhone pausa el sonido (una llamada, cambiar de app) no llega ni "terminó" ni "error" y la voz quedaba muda
  // hasta recargar la página. A los 12 s se da por terminada y se tira lo que esperaba (indicaciones ya viejas).
  grabada.guardia = setTimeout(function () { grabada.cola = []; grabada.sonando = false; }, 12000);
  var a = reproductor();
  sesionDeAudio();
  // v124: las frases se reproducen desde la memoria (bajarVozGrabada): antes cada pedazo de frase iba primero a internet
  // (con mala señal, hasta 4 s de espera por pedazo) y sin señal Safari podía no reproducirlas
  grabada.actual = url;
  a.src = (!grabada.sinMemoria && grabada.enMemoria[url]) || url;
  try {
    var p = a.play();
    if (p && p.catch) p.catch(function (e) {
      if (e && e.name === 'AbortError') return;   // se cambió el sonido antes de empezar: normal
      if (a.src.indexOf('blob:') === 0) {   // v124: falló la frase de la memoria: otra vez, con la dirección
        if (!grabada.sinMemoria) { grabada.sinMemoria = true; grabada.cola.unshift(url); setTimeout(siguienteGrabada, 50); }
        return;
      }
      grabada.sonando = false;
      grabada.cola = [];
      avisarVozFalla('el teléfono no dejó reproducir el sonido');
    });
  } catch (e) { grabada.sonando = false; }
}
// urgente: se descarta lo que estaba esperando (lo que está sonando termina)
function sonar(urls, urgente) {
  if (!urls.length) return;
  if (urgente) grabada.cola = [];
  grabada.cola = grabada.cola.concat(urls);
  if (!grabada.sonando) siguienteGrabada();
}
// Baja todas las frases una vez (quedan guardadas: sirven sin señal)
function bajarVozGrabada() {
  if (grabada.bajadas === voz.grabada) return;
  grabada.bajadas = voz.grabada;
  fetch('voz/frases.json').then(function (r) { return r.json(); }).then(function (lista) {
    lista.forEach(function (k, i) {
      setTimeout(function () {
        var u = urlClip(k);
        if (grabada.enMemoria[u]) return;
        fetch(u).then(function (r) { return r.ok ? r.blob() : null; })
          .then(function (b) { if (b && b.size) grabada.enMemoria[u] = URL.createObjectURL(b); })
          .catch(function () {});
      }, i * 40);
    });
  }).catch(function () { grabada.bajadas = false; });
}
// Distancia dicha ("300 metros", "1 coma 5 kilómetros") → grabación "En 300 metros"
function clipDistancia(t) {
  var m = /(\d+) metros/.exec(t);
  if (m) {
    var n = +m[1];
    n = n < 100 ? Math.max(30, Math.min(90, Math.round(n / 10) * 10)) : Math.min(1000, Math.round(n / 50) * 50);
    return 'd_' + n;
  }
  if (/un kilómetro/.test(t)) return 'd_1k';
  var k = /(\d+)(?: coma (\d))? kilómetros/.exec(t);
  if (k && +k[1] + (k[2] ? +k[2] / 10 : 0) < 1.3) return 'd_1k';
  return 'd_mas';
}
// Qué peligro es, por las palabras de la frase
function clipPeligro(t) {
  t = t.toLowerCase();
  var vel = /máxima (\d+)/.exec(t), clipVel = vel && +vel[1] >= 20 && +vel[1] <= 130 && +vel[1] % 10 === 0 ? 'v_' + vel[1] : null;
  var baja = /bajá a (\d+)/.exec(t), clipBaja = baja && +baja[1] >= 20 && +baja[1] <= 60 ? 'b_' + baja[1] : null;   // v108
  if (/curvas peligrosas/.test(t)) return clipBaja ? ['h_curvas', clipBaja] : ['h_curvas'];
  if (/curva peligrosa a la izquierda/.test(t)) return clipBaja ? ['h_curva_izq', clipBaja] : ['h_curva_izq'];
  if (/curva peligrosa a la derecha/.test(t)) return clipBaja ? ['h_curva_der', clipBaja] : ['h_curva_der'];
  if (/paso a nivel sin barrera/.test(t)) return ['h_tren_sin'];   // v105
  if (/paso a nivel/.test(t)) return ['h_tren'];
  if (/radar móvil/.test(t)) return ['h_radar_movil'];   // v111
  if (/radar/.test(t)) return clipVel ? ['h_radar', clipVel] : ['h_radar'];
  if (/cámara de semáforo|camara de semaforo/.test(t)) return ['h_camara'];
  // v89: clima
  if (/frontera/.test(t)) return ['h_frontera'];
  if (/feriado/.test(t)) return /no pasa/.test(t) ? ['h_feriado', 's_nopasa'] : ['h_feriado', 's_verificar'];
  if (/tormenta/.test(t)) return ['h_tormenta'];
  if (/hielo|nieve/.test(t)) return ['h_hielo'];
  if (/tierra mojad/.test(t)) return ['h_barro'];
  if (/viento/.test(t)) return ['h_viento'];
  if (/lluvia/.test(t)) return ['h_lluvia'];
  if (/niebla/.test(t)) return ['h_niebla'];
  var tipo = /caminera/.test(t) ? 'h_caminera' : /gendarmer/.test(t) ? 'h_gendarmeria' : /fitosanitari/.test(t) ? 'h_fito'
    : /control/.test(t) ? 'h_control' : /reporte/.test(t) ? 'h_reporte' : /\bzona\b|\bcentro\b/.test(t) ? 'h_zona' : /prohib|camiones grandes no/.test(t) ? 'h_prohibido'
    : /paso bajo|altura|puente/.test(t) ? 'h_altura' : /peso/.test(t) ? 'h_peso' : /largo/.test(t) ? 'h_largo'
    : /angost|ancho/.test(t) ? 'h_ancho' : /cortad|corte/.test(t) ? 'h_corte' : /obra/.test(t) ? 'h_obra'
    : /sin salida/.test(t) ? 'h_sinsalida' : /tierra|ripio/.test(t) ? 'h_tierra' : /barrera|port[oó]n|bolardo|cadena/.test(t) ? 'h_barrera' : /prohib|camiones grandes no/.test(t) ? 'h_prohibido' : 'h_otro';
  var fin = /no pasa/.test(t) ? 's_nopasa' : /si vas por esa calle|si la ruta pasa/.test(t) ? 's_sivas' : /verific/.test(t) ? 's_verificar' : null;
  return fin ? [tipo, fin] : [tipo];
}
// Qué maniobra es ("doblá a la izquierda hacia Avenida...")
function clipManiobra(t) {
  t = t.toLowerCase();
  var izq = /izquierda/.test(t), der = /derecha/.test(t), lado = izq ? 'izq' : der ? 'der' : '';
  if (/destino/.test(t)) return lado ? 'm_dest_' + lado : 'm_llegas';
  if (/rotonda|glorieta/.test(t)) {
    var n = /(\d)\s*(ª|a\b|°|º)?\s*salida/.exec(t), pal = /(primera|segunda|tercera|cuarta|quinta) salida/.exec(t);
    var num = n ? +n[1] : pal ? ['primera', 'segunda', 'tercera', 'cuarta', 'quinta'].indexOf(pal[1]) + 1 : 0;
    return num >= 1 && num <= 5 ? 'm_rot' + num : 'm_rot';
  }
  if (/pegá la vuelta|cambio de sentido|vuelta en u/.test(t)) return 'm_vuelta';
  if (/mantenete|seguí por la (izquierda|derecha)|manten[eé]/.test(t)) return lado ? 'm_mant_' + lado : 'm_recto';
  if (/salida|rampa/.test(t)) return lado ? 'm_salida_' + lado : 'm_salida';
  if (/incorpor/.test(t)) return 'm_incorp';
  if (!lado && /tom[aá] (la|el) (autopista|autov[ií]a|ruta|acceso|avenida|av\.)/.test(t)) return 'm_recto';   // v124
  if (lado && /cerrad|brusca/.test(t)) return 'm_' + lado + '_cer';
  if (lado && /levemente|ligeramente/.test(t)) return 'm_' + lado + '_lev';
  if (lado) return 'm_' + lado;
  if (/seguí|continu|recto|derecho/.test(t)) return 'm_recto';
  return 'm_otro';
}
// Pasa lo que diría la voz del teléfono a la lista de grabaciones. Las frases las arma esta misma página
// (navegación: "Cuidado. En 300 metros, paso bajo... Tu camión no pasa. Ahora, doblá a la derecha hacia X.").
var INICIO_FRASE = /\s(?=(?:Cuidado|Atención)\.|En \d|Ahora,|Seguí por \d|Llegaste a destino|Recalculando)/;
function clipsDe(texto) {
  var t = String(texto || '').trim(), out = [], vueltas = 0;
  function cuerpo() {   // hasta el comienzo de la frase siguiente
    var i = t.search(INICIO_FRASE), c = i < 0 ? t : t.slice(0, i);
    t = i < 0 ? '' : t.slice(i).trim();
    return c;
  }
  while (t && vueltas++ < 12) {
    var m;
    if ((m = /^Vamos\. Seguí la ruta azul\.\s*/.exec(t))) { out.push('vamos'); t = t.slice(m[0].length); }
    else if ((m = /^Recalculando la ruta\.\s*/.exec(t))) { out.push('recalc'); t = t.slice(m[0].length); }
    else if ((m = /^Llegaste a destino\.\s*/.exec(t))) { out.push('llegaste'); t = t.slice(m[0].length); }
    else if ((m = /^Voz prendida\.\s*/.exec(t))) { out.push('voz_on'); t = t.slice(m[0].length); }
    else if ((m = /^Ya llevás varias horas manejando\.[^.]*\.\s*/.exec(t))) { out.push('descanso'); t = t.slice(m[0].length); }
    else if ((m = /^Seguí por [^.]*\.\s*/.exec(t))) { out.push('seguir'); t = t.slice(m[0].length); }
    else if ((m = /^(Cuidado|Atención)\.\s*(?:(Acá)|(?:En|A) ([^,]+)),\s*/.exec(t))) {
      t = t.slice(m[0].length);
      out.push(m[1] === 'Cuidado' ? 'cuidado' : 'atencion', m[2] ? 'aca' : clipDistancia(m[3]));
      out = out.concat(clipPeligro(cuerpo()));
    } else if ((m = /^En ([^,]+),\s*/.exec(t))) {
      t = t.slice(m[0].length);
      out.push(clipDistancia(m[1]), clipManiobra(cuerpo()));
    } else if ((m = /^Ahora,\s*/.exec(t))) {
      t = t.slice(m[0].length);
      out.push('ahora', clipManiobra(cuerpo()));
    } else { out.push('m_otro'); break; }
  }
  return out;
}
function decirGrabado(texto, urgente) {
  bajarVozGrabada();
  sonar(clipsDe(texto).map(urlClip), urgente);
}
function hablar(texto, urgente) {
  if (!nav.voz || !texto) return;
  if (voz.motor === 'grabada') { decirGrabado(texto, urgente); return; }
  texto = paraDecir(texto);
  sesionDeAudio();
  if (!hayVoz()) { avisarVozFalla(); return; }
  decirFrase(texto, urgente, function (ok, detalle) { if (!ok) avisarVozFalla(detalle); });
}
// Botón "Probar la voz": habla y muestra qué pasó (sirve para saber por qué no habla en un teléfono)
// iPhone: con el teléfono en silencio las páginas web no suenan. Se pide sonar "como una app de música"
// (navigator.audioSession, iOS 16.4 o más nuevo), que suena aunque esté en silencio.
function sesionDeAudio() {
  try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) { /* nada */ }
}
sesionDeAudio();
// Un pitido corto (un archivo de sonido armado acá, no Web Audio: en el iPhone suena aunque esté en silencio y
// además "despierta" el sonido de la página). Si se escucha el pitido pero no la voz, lo que falla es la voz.
var sonidoPitido = null;
function archivoPitido() {
  if (sonidoPitido) return sonidoPitido;
  // v109: ya NO suena (el chofer: "sacale el pitido, es re molesto"). Es un sonido mudo de 0,1 s: igual sirve para
  // "habilitar" el reproductor en el iPhone al tocar ▶ Ir (después puede hablar sin que toquen la pantalla).
  var hz = 8000, n = Math.round(hz * 0.1), b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  function txt(o, t) { for (var k = 0; k < t.length; k++) b[o + k] = t.charCodeAt(k); }
  txt(0, 'RIFF'); v.setUint32(4, 36 + n, true); txt(8, 'WAVE'); txt(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, hz, true);
  v.setUint32(28, hz, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); txt(36, 'data'); v.setUint32(40, n, true);
  for (var i = 0; i < n; i++) {
    b[44 + i] = 128;   // silencio
  }
  var bin = '';
  for (var q = 0; q < b.length; q++) bin += String.fromCharCode(b[q]);
  sonidoPitido = 'data:audio/wav;base64,' + btoa(bin);
  return sonidoPitido;
}
function pitido() {
  sesionDeAudio();
  // en el reproductor de la voz grabada: así ese reproductor queda "habilitado" para sonar después sin tocar
  try { sonar([archivoPitido()], true); return true; } catch (e) { return false; }
}
function probarVoz() {
  if (voz.motor === 'grabada') {
    pitido();
    bajarVozGrabada();
    sonar([urlClip('prueba')]);
    if (!nav.voz) { nav.voz = true; guardar('mapa-camiones:voz', true); }
    mostrarMensaje('🔊 Tiene que sonar "Hola, soy la voz de Buena Ruta". Si no escuchás nada, ' +
                   'subí el volumen con los botones del costado del teléfono (con el silencio puesto también tiene que sonar).');
    ocultarMensajeLuego(12000);
    return;
  }
  var hubo = pitido();
  if (!hayVoz()) { mostrarMensaje('🔇 ' + textoSinVoz(), true); return; }
  var voces = vocesDelTelefono(), es = voces.filter(function (x) { return /^es/i.test(x.lang); });
  mostrarMensaje('🔊 Ahora habla la voz...');
  setTimeout(function () { probarVoz2(voces, es, hubo); }, 900);
}
function probarVoz2(voces, es, hubo) {
  decirFrase('Hola. Soy la voz de Buena Ruta. Si me escuchás, la voz anda bien.', true, function (ok, detalle) {
    var datos = ' (voces en español: ' + es.length + ' de ' + voces.length + (detalle && ok ? '; modo ' + detalle : '') +
                ')';
    if (ok) {
      mostrarMensaje('✓ El teléfono dice que está hablando' + datos + '. Si no escuchaste nada: subí el ' +
                     'volumen "multimedia" y fijate si el sonido se va a un parlante Bluetooth (el del camión o auriculares). ' +
                     'Si sigue sin hablar: Ajustes del teléfono → "Texto a voz" → elegí ' +
                     '"Servicios de voz de Google" e instalá Español.');
      if (!nav.voz) { nav.voz = true; guardar('mapa-camiones:voz', true); }
    } else {
      mostrarMensaje('🔇 El teléfono no habló' + (detalle ? ' (error: ' + detalle + ')' : '') + datos +
                     '. Revisá en Ajustes del teléfono → "Texto a voz" que haya una voz en español instalada.', true);
    }
    ocultarMensajeLuego(30000);
  });
}

function textoDistancia(m) {
  if (m >= 1000) return numero(m / 1000, 1) + ' km';
  if (m >= 100) return (Math.round(m / 50) * 50) + ' m';
  return (Math.round(m / 10) * 10) + ' m';
}
function vozDistancia(m) {
  if (m >= 1000) {   // v89: se redondea antes (4.999 m decía "5 coma 0 kilómetros")
    var km = Math.round(m / 100) / 10;
    return km === 1 ? 'un kilómetro' : (km % 1 === 0 ? String(km) : numero(km, 1).replace(',', ' coma ')) + ' kilómetros';
  }
  return (m >= 100 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10) + ' metros';
}
// "Gire a la derecha a Avenida Juan B. Justo." -> "gire a la derecha a Avenida Juan B. Justo"
function frase(texto) {
  var t = String(texto || '').replace(/\.\s*$/, '');
  return t.charAt(0).toLowerCase() + t.slice(1);
}

function empezarNavegacion(rutaElegida) {
  var r = rutaElegida || (ruta.opciones && ruta.opciones[ruta.elegida || 0]);
  if (!r) return;
  nav.r = r;
  nav.acum = [0];
  for (var i = 1; i < r.puntos.length; i++) nav.acum.push(nav.acum[i - 1] + L.latLng(r.puntos[i - 1]).distanceTo(r.puntos[i]));
  nav.maniobras = r.pasos.map(function (p, n) {
    var idx = p.ini == null ? null : Math.min(p.ini, r.puntos.length - 1);
    var llegada = /^(Llegar|Su destino|Tu destino|Has llegado|Llegaste|Lleg[óo])/i.test(p.texto || '');
    var lado = /izquierda/i.test(p.texto) ? ', a la izquierda' : /derecha/i.test(p.texto) ? ', a la derecha' : '';
    return { n: n, texto: llegada ? 'Llegás a destino' + lado : p.texto, llegada: llegada, cartel: p.cartel || null,
             idx: idx, dist: idx == null ? null : nav.acum[idx] };
  }).filter(function (m) { return m.dist != null && m.n > 0; });   // la primera es "salí hacia..."
  nav.avisos = (r.avisos || []).map(function (a, n) {
    // "orden" = tramo de la ruta donde empieza el lugar (lo calcula revisarRuta)
    var mejor = a.orden != null ? Math.min(a.orden, r.puntos.length - 1) : 0;
    if (a.orden == null) {
      var dmin = Infinity;
      for (var k = 0; k < r.puntos.length; k++) {
        var d = a.latlng.distanceTo(r.puntos[k]);
        if (d < dmin) { dmin = d; mejor = k; }
      }
    }
    return { n: n, texto: a.corto || a.texto, voz: a.voz, rojo: !!a.rojo, dist: nav.acum[mejor] };   // v91: corto (feriado)
  });
  // controles policiales: se avisan como un peligro, pero sin alarma
  var VOZ_CONTROL = { policial: 'control policial', vial: 'control de la policía caminera', frontera: 'paso de frontera',
                      gendarmeria: 'control de Gendarmería', fitosanitario: 'control fitosanitario',
                      radar: 'radar de velocidad', camara: 'cámara de semáforo', radar_movil: 'zona de radar móvil' };
  (r.controles || controlesEnRuta(r.puntos)).forEach(function (c, k) {
    var p = c.item.f.properties, tipo = CONTROLES[p.tipo] || CONTROLES.policial;
    var maxRadar = p.tipo === 'radar' && p.maxima ? maximaCamion(p.maxima) : null;
    nav.avisos.push({ n: 'ctl' + k, texto: tipo.nombre + (maxRadar ? ', máxima ' + maxRadar + ' km/h' : ''),
                      voz: (VOZ_CONTROL[p.tipo] || 'control policial') + (maxRadar ? ', máxima ' + maxRadar + ' kilómetros por hora' : ''),
                      maxima: maxRadar, icono: tipo.icono + ' ', rojo: false,
                      dist: nav.acum[Math.min(c.orden, nav.acum.length - 1)] +
                            (c.t || 0) * ((nav.acum[c.orden + 1] || nav.acum[c.orden]) - nav.acum[c.orden]) });
  });
  // v108: curvas peligrosas (sin alarma, con la velocidad aconsejada)
  (r.curvas || curvasEnRuta(r)).forEach(function (c, k) {
    nav.avisos.push({ n: 'curva' + k, texto: c.texto, voz: c.voz, icono: '⚠️ ', rojo: false, curva: true, dist: c.m });
  });
  // v105: pasos a nivel: se avisan como un control (sin alarma), para bajar la velocidad
  (r.trenes || pasosTrenEnRuta(r.puntos)).forEach(function (c, k) {
    var p = c.item.f.properties, sinB = sinBarrera(p);
    nav.avisos.push({ n: 'tren' + k, texto: nombrePasoTren(p) + ': bajá la velocidad', tren: true,
                      voz: sinB ? 'paso a nivel sin barrera, bajá la velocidad y mirá a los dos lados' : 'paso a nivel, bajá la velocidad',
                      icono: '🚂 ', rojo: false,
                      dist: nav.acum[Math.min(c.orden, nav.acum.length - 1)] +
                            (c.t || 0) * ((nav.acum[c.orden + 1] || nav.acum[c.orden]) - nav.acum[c.orden]) });
  });
  if (r.clima) agregarClimaANav(r);   // v89: viento, lluvia, niebla... (si el pronóstico ya llegó)
  nav.idx = 0; nav.dichos = {}; nav.fuera = 0; nav.posAnterior = null; nav.activo = true; nav.recalculando = false; nav.primera = true;
  guardarViajeLuego(r, true);   // v113: si el iPhone recarga la página, el viaje se puede seguir
  ocultarSeguirViaje();
  nav.primeraCamara = !ruta.esRecalculo;
  if (!ruta.esRecalculo) nav.ultimaVuelta = null;
  nav.recorrido = 0;
  if (!ruta.esRecalculo) nav.posRecalculo = null;
  // v83: la ruta arranca en la calle más cercana. Si el camión está adentro de una estación, un parador o un playón (más
  // de 60 m), hasta que salga a la calle no está "fuera de la ruta" (antes recalculaba cada 30 s con el camión parado).
  // (solo hasta 500 m: más lejos no es un playón, es que la salida elegida no es donde está el camión)
  var desdeAca = ruta.desde && ruta.desde.latlng ? L.latLng(ruta.desde.latlng) : null;
  var inicioRuta = L.latLng(r.puntos[0]), d0 = desdeAca ? desdeAca.distanceTo(inicioRuta) : 0;
  nav.alInicio = d0 > NAV.FUERA_DE_RUTA_M && d0 < 500 ? { punto: inicioRuta, d0: d0 } : null;
  nav.sesion = (nav.sesion || 0) + 1;   // un recálculo viejo no pisa una navegación nueva
  nav.volandoHasta = 0;
  nav.grilla = null;
  try { nav.carriles = mapearCarriles(); } catch (e) { nav.carriles = []; }   // v97
  limpiarTablero();   // v95: ruta nueva (o recalculada): la flecha del giro se vuelve a armar
  volverACentrar(false);
  abrirPanelRuta(false);
  abrirPanel(false);
  document.getElementById('nav-cartel').hidden = false;
  document.getElementById('nav-abajo').hidden = false;
  resumenNav(nav.acum[nav.acum.length - 1]);
  medirHoja();
  document.body.classList.add('navegando');
  ponerModoViaje(true);   // v94
  if (!ruta.esRecalculo) {   // v94: la pantalla cambia con una animación (los carteles entran desde arriba y abajo)
    mostrarIntroViaje();   // v95
    document.body.classList.add('entrando-viaje');
    clearTimeout(nav.timerEntrada);
    nav.timerEntrada = setTimeout(function () { document.body.classList.remove('entrando-viaje'); }, 1200);
  }
  ponerVozBoton();
  ponerRumboBoton();
  nav.ultimoRumbo = null;
  ponerBrujula();
  mostrarCartelNav('Buscando tu ubicación...', '');
  if (!ruta.esRecalculo && nav.voz) pitido();
  if (!ruta.esRecalculo) hablar('Vamos. Seguí la ruta azul.', true);
  // si la voz quedó apagada (botón 🔇) o el navegador no habla, se dice en pantalla (antes no avisaba nada)
  if (!ruta.esRecalculo && !nav.voz) {
    mostrarMensaje('🔇 La voz está apagada. Tocá 🔇 abajo para prenderla.');
    ocultarMensajeLuego(10000);
  } else if (!ruta.esRecalculo && !hayVoz()) avisarVozFalla();
  ruta.esRecalculo = false;
  pedirPantallaPrendida();
  // si el GPS ya estaba andando, la cámara de navegación se acomoda sola (antes tocarUbicacion() la cortaba:
  // quedaba con el norte arriba y más lejos); si no, se prende el GPS
  if (ubicacion.ultima) seguirNavegacion(ubicacion.ultima);
  else {
    // sin GPS todavía: la cámara de viaje se pone en la salida, mirando hacia donde arranca la ruta
    if (nav.primeraCamara && r.puntos.length > 1) {
      nav.ultimoRumbo = rumboEnRuta({ idx: 0 });
      seguirConCamara(L.latLng(r.puntos[0]));
      nav.primeraCamara = true;   // cuando llegue el GPS, se vuelve a acomodar suave
    }
    tocarUbicacion();
  }
}

function terminarNavegacion(mensaje) {
  volverACentrar(false);
  nav.activo = false;
  clearTimeout(VIAJE_GUARDADO.timer);
  marcarViajeNavegando(false);   // v113
  ponerTerreno(null);   // v98
  pararCamion();
  cancelAnimationFrame(anim.raf); anim.raf = 0; anim.r = null; anim.mDisp = null;   // v102
  // v124: al terminar, mapa derecho, norte arriba y sin el margen del viaje, TODO en un solo movimiento. Antes el margen
  // se sacaba con setPadding, que corta el movimiento anterior: el mapa quedaba inclinado y girado, sin forma de enderezarlo.
  anim.margen = null;
  gl.easeTo({ bearing: 0, pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 600 });
  clearTimeout(nav.timerDerecho);
  nav.timerDerecho = setTimeout(function () {   // por si otro movimiento lo cortó a la mitad
    if (!nav.activo && gl.getPitch() > 0.5) gl.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  }, 1500);
  grabada.cola = [];   // v124: al salir no sigue hablando lo que quedaba en espera
  acopladoDerecho();
  if (ubicacion.punto) {
    ubicacion.punto.setRotation(0);
    if (ubicacion.ultima) ubicacion.punto.setLngLat([ubicacion.ultima.lng, ubicacion.ultima.lat]);
  }
  ponerModoViaje(false);
  document.body.classList.remove('entrando-viaje');
  limpiarTablero();   // v95
  ponerBrujula();
  nav.recalculando = false;
  nav.sesion = (nav.sesion || 0) + 1;
  ruta.alTerminarCalculo = null;   // si estaba recalculando, al terminar no vuelve a arrancar sola
  document.getElementById('nav-cartel').hidden = true;
  document.getElementById('nav-abajo').hidden = true;
  medirHoja();
  document.body.classList.remove('navegando');
  if (nav.wake) { try { nav.wake.release(); } catch (e) { /* nada */ } nav.wake = null; }
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  if (mensaje) { mostrarMensaje(mensaje); ocultarMensajeLuego(6000); }
}

// ===== v113: EL VIAJE NO SE PIERDE SI LA PÁGINA SE RECARGA =====
// En el iPhone, al ir a otra app (WhatsApp) Safari a veces recarga la página y se perdía la ruta: había que buscar el
// destino otra vez y, sin señal, no se podía. Ahora la ruta elegida (puntos, indicaciones, paradas) queda guardada en el
// teléfono y al abrir aparece "▶ Seguir el viaje a X". No arranca sola: el toque hace falta para que el iPhone deje
// hablar a la voz y mantener la pantalla prendida. Se borra al llegar, al cancelar la ruta y a las 24 h.
var VIAJE_GUARDADO = { clave: 'mapa-camiones:viaje', cache: 'mapa-camiones-viaje-actual', url: 'viaje-actual.json',
                       horas: 24, timer: 0, ultimoT: 0 };
function datosDelViaje(r, navegando) {
  var lugar = function (x) { return x && x.latlng ? { lat: +L.latLng(x.latlng).lat.toFixed(6), lng: +L.latLng(x.latlng).lng.toFixed(6),
                                                       nombre: x.nombre, pasada: !!x.pasada } : null; };
  var tierraR = [];
  try { tierraR = tramosDeTierra(r.puntos).map(function (x) { return [x.i0, x.i1]; }); } catch (e) { /* sin tierra */ }
  return {
    t: Date.now(), navegando: !!navegando, desde: lugar(ruta.desde), hasta: lugar(ruta.hasta),
    paradas: ruta.paradas.map(function (c) { return lugar(ruta[c]); }).filter(Boolean),
    r: { puntos: r.puntos, pasos: r.pasos, km: r.km, segundos: r.segundos, servicio: r.servicio, vueltas: r.vueltas || 0,
         kmChicas: r.kmChicas == null ? null : r.kmChicas, esquivados: r.esquivados || 0, largo: !!r.largo, tierra: tierraR }
  };
}
// Se guarda un momento después (mostrarRuta se llama varias veces seguidas)
function guardarViajeLuego(r, navegando) {
  clearTimeout(VIAJE_GUARDADO.timer);
  VIAJE_GUARDADO.timer = setTimeout(function () {
    if (!ruta.hasta || !r || !r.puntos) return;
    var d;
    try { d = datosDelViaje(r, navegando); } catch (e) { console.warn('No pude guardar el viaje', e); return; }
    var texto = JSON.stringify(d);
    var marca = { t: d.t, navegando: d.navegando, nombre: d.hasta ? d.hasta.nombre : '', km: r.km, segundos: r.segundos };
    VIAJE_GUARDADO.ultimoT = d.t;
    // la ruta entera (puede pesar 1 MB) va al almacenamiento grande; en localStorage solo la marca chiquita
    var enCache = window.caches ? caches.open(VIAJE_GUARDADO.cache).then(function (c) {
      return c.put(VIAJE_GUARDADO.url, new Response(texto, { headers: { 'Content-Type': 'application/json' } }));
    }).then(function () { marca.donde = 'cache'; }) : Promise.reject();
    enCache.catch(function () {
      try { localStorage.setItem(VIAJE_GUARDADO.clave + '-ruta', texto); marca.donde = 'local'; } catch (e) { marca.donde = null; }
    }).then(function () { if (marca.donde) guardar(VIAJE_GUARDADO.clave, marca); });
  }, 400);
}
function marcarViajeNavegando(si) {
  var m = leerGuardado(VIAJE_GUARDADO.clave);
  if (m) { m.navegando = !!si; m.t = Date.now(); guardar(VIAJE_GUARDADO.clave, m); }
}
function borrarViajeGuardado() {
  clearTimeout(VIAJE_GUARDADO.timer);
  try { localStorage.removeItem(VIAJE_GUARDADO.clave); localStorage.removeItem(VIAJE_GUARDADO.clave + '-ruta'); } catch (e) { /* nada */ }
  if (window.caches) caches.delete(VIAJE_GUARDADO.cache).catch(function () {});
  ocultarSeguirViaje();
}
// Navegando: cada 5 min se renueva la hora de la marca (un viaje largo no "vence" mientras se maneja)
setInterval(function () { if (nav.activo && ruta.hasta) marcarViajeNavegando(true); }, 5 * 60 * 1000);

function leerViajeGuardado(marca) {
  if (marca.donde === 'local') {
    try { return Promise.resolve(JSON.parse(localStorage.getItem(VIAJE_GUARDADO.clave + '-ruta'))); } catch (e) { return Promise.resolve(null); }
  }
  if (!window.caches) return Promise.resolve(null);
  return caches.open(VIAJE_GUARDADO.cache).then(function (c) { return c.match(VIAJE_GUARDADO.url); })
    .then(function (resp) { return resp ? resp.json() : null; }).catch(function () { return null; });
}
function ocultarSeguirViaje() {
  var b = document.getElementById('seguir-viaje');
  if (b) b.remove();
}
// Al abrir la página: si quedó un viaje guardado (de menos de 24 h), el botón para seguirlo
function ofrecerSeguirViaje() {
  var m = leerGuardado(VIAJE_GUARDADO.clave);
  if (!m || !m.t || Date.now() - m.t > VIAJE_GUARDADO.horas * 3600000) { if (m) borrarViajeGuardado(); return; }
  var caja = document.createElement('div');
  caja.id = 'seguir-viaje';
  caja.className = 'seguir-viaje';
  caja.innerHTML = '<button type="button" class="seguir-viaje-ir">' +
    '<span class="seguir-viaje-titulo">▶ ' + (m.navegando ? 'Seguir el viaje' : 'Volver a la ruta') + '</span>' +
    '<span class="seguir-viaje-destino">a ' + esc(m.nombre || 'tu destino') + '</span></button>' +
    '<button type="button" class="seguir-viaje-no" aria-label="No, borrar ese viaje">✕</button>';
  document.body.appendChild(caja);
  caja.querySelector('.seguir-viaje-no').addEventListener('click', function () {
    borrarViajeGuardado();
    mostrarMensaje('Listo, borré ese viaje.');
    ocultarMensajeLuego(2500);
  });
  caja.querySelector('.seguir-viaje-ir').addEventListener('click', function () {
    // con el toque: el iPhone deja sonar la voz y mantener la pantalla prendida (después ya no hay "toque")
    if (m.navegando) {
      if (nav.voz) pitido();
      pedirPantallaPrendida();
    }
    caja.querySelector('.seguir-viaje-titulo').textContent = 'Cargando el viaje...';
    caja.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    seguirViajeGuardado(m).then(function (ok) {
      ocultarSeguirViaje();
      if (!ok) {
        borrarViajeGuardado();
        mostrarMensaje('No pude recuperar el viaje. Buscá el destino de nuevo en "¿A dónde vas?".', true);
        ocultarMensajeLuego(7000);
      }
    });
  });
}
// Espera a que esté la lista de zonas (hace falta para revisar la ruta); sin ella sigue igual a los 20 s
function esperarZonas() {
  return new Promise(function (listo) {
    var inicio = Date.now();
    (function mirar() {
      if (zonasIndice.length || Date.now() - inicio > 20000) listo();
      else setTimeout(mirar, 200);
    })();
  });
}
function seguirViajeGuardado(marca) {
  return Promise.all([leerViajeGuardado(marca), esperarZonas()]).then(function (res) {
    var d = res[0];
    if (!d || !d.r || !d.r.puntos || d.r.puntos.length < 2 || !d.hasta) return false;
    if (!camion) { abrirVentanaCamion(); }
    // los puntos del viaje, como estaban (sin calcular de nuevo)
    ruta.numeroCalculo = (ruta.numeroCalculo || 0) + 1;
    ruta.paradas.slice().forEach(function (c) { sacarParada(c, true); });
    if (d.desde) ponerPunto('desde', [d.desde.lat, d.desde.lng], d.desde.nombre);
    ponerPunto('hasta', [d.hasta.lat, d.hasta.lng], d.hasta.nombre);
    (d.paradas || []).forEach(function (p) {
      var id = agregarParada(true);
      if (!id) return;
      ponerPunto(id, [p.lat, p.lng], p.nombre);
      ruta[id].pasada = !!p.pasada;
    });
    var input = document.getElementById('ruta-hasta');
    if (input) input.value = d.hasta.nombre;
    var c = d.r;
    if (c.tierra && c.tierra.length) anotarTierra(c.puntos, c.tierra);
    delete c.tierra;
    decidirEvitarCapital(L.latLng(c.puntos[0]), L.latLng(d.hasta.lat, d.hasta.lng), paradasElegidas());
    // las restricciones del camino (si no hay señal, las que el teléfono ya tenía guardadas) y se revisa de nuevo
    var listas = [c.puntos];
    var cargar = function (f) { return Promise.resolve().then(function () { return f(listas); }).catch(function (e) { console.warn(e); }); };
    return Promise.all([cargar(cargarZonasEnRutas), cargar(cargarPaisEnRutas), cargar(cargarCortesEn)]).then(function () {
      c.avisos = revisarRuta(c.puntos, c.pasos);
      c.rojos = c.avisos.filter(function (x) { return x.rojo; }).length;
      c.sinRevisar = zonasSinCargarEnRutas(listas);
      ruta.opciones = [c];
      abrirPanelRuta(true);
      modoResultado(true);
      document.getElementById('ruta-resultado').hidden = false;
      mostrarRuta(0, marca.navegando);
      if (marca.navegando) { nav.reanudado = true; empezarNavegacion(); }
      return true;
    });
  }).catch(function (e) { console.error(e); return false; });
}
setTimeout(ofrecerSeguirViaje, 600);

// v113: en el iPhone, abierta desde Safari, la barra de Safari ocupa lugar y Safari recarga más seguido la página.
// Agregada a la pantalla de inicio se abre como una app (pantalla completa). El iPhone no tiene un botón para
// instalar, así que se explican los pasos UNA vez (no navegando ni con otra cosa abierta).
var CLAVE_AVISO_INICIO = 'mapa-camiones:aviso-inicio';
function esIphoneEnSafari() {
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios && !navigator.standalone && !window.matchMedia('(display-mode: standalone)').matches && !navegadorDeApp() &&
         !/CriOS|FxiOS|EdgiOS/.test(ua);
}
function ofrecerPantallaInicio(intento) {
  if (!esIphoneEnSafari() || leerGuardado(CLAVE_AVISO_INICIO)) return;
  var ocupado = nav.activo || document.getElementById('seguir-viaje') || (panelRuta && !panelRuta.hidden) ||
                document.querySelector('.maplibregl-popup') || !camion || !panel.hidden ||
                !document.getElementById('ventana-camion') || !document.getElementById('ventana-camion').hidden;
  if (ocupado) { if ((intento || 0) < 20) setTimeout(function () { ofrecerPantallaInicio((intento || 0) + 1); }, 30000); return; }
  var caja = document.createElement('div');
  caja.id = 'aviso-inicio';
  caja.className = 'aviso-inicio';
  caja.innerHTML = '<b>📲 Usala como una app</b>' +
    '<p>Se ve en pantalla completa, sin la barra de Safari: más lugar para el mapa.</p>' +
    '<ol><li>Tocá <b>Compartir</b> <span class="aviso-inicio-icono">⬆</span> (en algunos iPhone está adentro de los tres puntitos <b>···</b>).</li>' +
    '<li>Elegí <b>Agregar a inicio</b> y después <b>Agregar</b>.</li>' +
    '<li>Abrila desde el ícono <b>Camiones</b> de tu pantalla.</li></ol>' +
    '<p class="aviso-inicio-chico">La primera vez puede pedirte de nuevo las medidas del camión.</p>' +
    '<button type="button">Entendido</button>';
  document.body.appendChild(caja);
  guardar(CLAVE_AVISO_INICIO, true);
  caja.querySelector('button').addEventListener('click', function () { caja.remove(); });
}
setTimeout(ofrecerPantallaInicio, 20000);

function pedirPantallaPrendida() {
  if (!('wakeLock' in navigator) || nav.wake) return;
  navigator.wakeLock.request('screen').then(function (w) {
    nav.wake = w;
    w.addEventListener('release', function () { nav.wake = null; });
  }).catch(function () { /* el teléfono no deja: se puede apagar la pantalla */ });
}
// v110 (el chofer: "¿podemos poner uso en segundo plano?"): una página web en el iPhone NO puede seguir con el GPS ni
// hablar cuando se cambia de app o se bloquea la pantalla (Apple la congela; solo una app de la tienda puede). Lo que sí:
// al volver, la navegación sigue sola enseguida: se vuelve a pedir el GPS (el iPhone a veces lo corta), el camión va
// directo a donde estás (sin arrastrarse) y se avisa con un cartel.
var segundoPlano = { desde: 0 };
document.addEventListener('visibilitychange', function () {
  if (!nav.activo) return;
  if (document.visibilityState === 'hidden') { segundoPlano.desde = Date.now(); return; }
  pedirPantallaPrendida();
  var afuera = segundoPlano.desde ? Date.now() - segundoPlano.desde : 0;
  segundoPlano.desde = 0;
  if (afuera < 4000) return;
  mapa.stopLocate();
  mapa.locate({ watch: true, enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  anim.mDisp = null;
  // v124: después de un rato en otra app podés estar mucho más adelante: se te busca en TODA la ruta (antes, solo cerca de
  // donde estabas: daba "fuera de la ruta" de más) y, si el sonido quedó pausado a mitad de una frase, se destraba
  nav.primera = true; nav.reanudado = true;
  if (grabada.el && grabada.el.paused) { clearTimeout(grabada.guardia); grabada.cola = []; grabada.sonando = false; }
  mostrarMensaje('Volviste al mapa: sigo con la ruta desde donde estás.');
  ocultarMensajeLuego(3500);
});

// Barra de abajo: "14:35 llegada" y "12 min · 7,4 km". El tiempo es el de la ruta (de auto), en proporción a lo que falta.
function resumenNav(faltaM) {
  var total = nav.acum[nav.acum.length - 1] || 1, seg = (nav.r && nav.r.segundos || 0) * Math.max(0, faltaM) / total;
  var llega = new Date(Date.now() + seg * 1000);
  document.getElementById('nav-falta-tiempo').textContent = duracion(seg);
  document.getElementById('nav-falta-resto').textContent = textoDistancia(faltaM) + ' · llegás ' +
    ('0' + llega.getHours()).slice(-2) + ':' + ('0' + llega.getMinutes()).slice(-2);
}
// v94: flecha grande de lo que hay que hacer (como los GPS): sale del texto de la indicación
var FLECHAS_NAV = {
  recto: '<path d="M12 2.5l6.5 7h-4.6V21.5h-3.8V9.5H5.5z"/>',
  der: '<path d="M6 21.5V12.8a4 4 0 0 1 4-4h5.2V4.5l6.3 6.2-6.3 6.2v-4.3H10.3a.6.6 0 0 0-.6.6v8.3z"/>',
  izq: '<path d="M18 21.5V12.8a4 4 0 0 0-4-4H8.8V4.5L2.5 10.7l6.3 6.2v-4.3h4.9a.6.6 0 0 1 .6.6v8.3z"/>',
  leveDer: '<path d="M8.2 21.5v-6.8a4 4 0 0 1 1.2-2.9l5.4-5.3-2.6-2.6h8.3v8.3l-2.7-2.7-5.3 5.3a.6.6 0 0 0-.2.5v6.2z"/>',
  leveIzq: '<path d="M15.8 21.5v-6.8a4 4 0 0 0-1.2-2.9L9.2 6.5l2.6-2.6H3.5v8.3l2.7-2.7 5.3 5.3a.6.6 0 0 1 .2.5v6.2z"/>',
  vuelta: '<path d="M6 21.5V9a5.5 5.5 0 0 1 11 0v5.2h3.2L15.3 20l-4.9-5.8h3.2V9a2.1 2.1 0 0 0-4.2 0v12.5z"/>',
  rotonda: '<path d="M10.2 21.5v-6.1a5.6 5.6 0 1 1 7.2-6.9l2.6-1.2.4 7-6.4-2.7 2.3-1.1a2.6 2.6 0 1 0-2.4 3.5h.1v7.5z"/>',
  llegada: '<path d="M5.5 22V2.5h2.3v1.2h12.7l-3.4 5 3.4 5H7.8V22z"/>',
  alerta: '<path fill-rule="evenodd" d="M12 2 23 21H1zm-1.3 6.5v6.3h2.6V8.5zm0 8.2v2.5h2.6v-2.5z"/>',
  gps: '<path fill-rule="evenodd" d="M11 1h2v3.1a8 8 0 0 1 6.9 6.9H23v2h-3.1a8 8 0 0 1-6.9 6.9V23h-2v-3.1A8 8 0 0 1 4.1 13H1v-2h3.1A8 8 0 0 1 11 4.1zm1 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 2.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z"/>'
};
function flechaNav(distancia, texto) {
  var t = String(texto || ''), d = String(distancia || '');
  if (/^(Fuera de la ruta|Recalculando|Sin ruta nueva)/.test(d)) return 'alerta';
  if (/^Buscando/.test(d)) return 'gps';
  if (/destino|Llegás/i.test(t)) return 'llegada';
  if (/rotonda/i.test(t)) return 'rotonda';
  if (/\ben U\b|retorno|media vuelta|vuelta en U/i.test(t)) return 'vuelta';
  var izq = /izquierda/i.test(t), der = /derecha/i.test(t);
  if ((izq || der) && /leve|ligera|mantenete|manten[eé]|salida|bifurcaci|desv[ií]o|incorpor/i.test(t)) return izq ? 'leveIzq' : 'leveDer';
  if (izq) return 'izq';
  if (der) return 'der';
  return 'recto';
}
function mostrarCartelNav(distancia, texto, peligro) {
  var fl = document.getElementById('nav-flecha');
  if (fl) {
    var tipo = flechaNav(distancia, texto);
    if (fl.getAttribute('data-tipo') !== tipo) {
      fl.setAttribute('data-tipo', tipo);
      fl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + FLECHAS_NAV[tipo] + '</svg>';
    }
  }
  document.getElementById('nav-distancia').textContent = distancia;
  document.getElementById('nav-texto').textContent = texto;
  document.getElementById('nav-peligro').textContent = peligro || '';
  document.getElementById('nav-peligro').hidden = !peligro;
}

// Dónde estoy sobre la ruta: tramo más cercano (buscando cerca del último) y metros recorridos
function ubicarEnRuta(pos) {
  var pts = nav.r.puntos, desde = Math.max(0, nav.idx - 10), hasta = Math.min(pts.length - 1, nav.idx + 400);
  if (nav.primera) {
    hasta = pts.length - 1;
    // v115: al seguir un viaje guardado (la página se recargó) el camión puede estar en cualquier parte: toda la ruta
    if (!nav.reanudado) for (var h = 1; h < pts.length; h++) { if (nav.acum[h] > 3000) { hasta = h; break; } }
  }
  var kx = 111320 * Math.cos(pos.lat * Math.PI / 180), ky = 110540;
  var px = pos.lng * kx, py = pos.lat * ky, mejor = { d: Infinity, i: nav.idx, t: 0 };
  for (var i = desde; i < hasta; i++) {
    var ax = pts[i][1] * kx, ay = pts[i][0] * ky, bx = pts[i + 1][1] * kx, by = pts[i + 1][0] * ky;
    var vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
    var t = L2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2)) : 0;
    var d = Math.hypot(ax + t * vx - px, ay + t * vy - py);
    if (d < mejor.d) mejor = { d: d, i: i, t: t };
  }
  var recorrido = nav.acum[mejor.i] + mejor.t * (nav.acum[mejor.i + 1] - nav.acum[mejor.i]);
  return { fuera: mejor.d, idx: mejor.i, recorrido: recorrido };
}

function seguirNavegacion(pos) {
  if (!nav.activo) return;
  controlarDescanso();   // v89: hace cuánto que manejás sin parar
  // mientras se recalcula, el mapa sigue al camión igual (si no, se iba de la pantalla justo cuando te perdiste)
  if (nav.recalculando) { nav.ultimaPos = pos; seguirConCamara(pos); return; }
  nav.ultimaPos = pos;
  // v125: parado 25 segundos a menos de 120 m del destino (adentro de una planta, un puerto, un playón) = llegaste.
  // Antes solo contaba llegar al final de la línea azul: si no, la ruta quedaba abierta y al otro día aparecía "Seguir el viaje".
  // (solo si ya hiciste casi todo el camino: en un viaje de ida y vuelta la salida también queda al lado del destino)
  if (ruta.hasta && ruta.hasta.latlng && nav.acum && nav.acum[nav.acum.length - 1] - (nav.recorrido || 0) < 2000 &&
      L.latLng(pos).distanceTo(ruta.hasta.latlng) < 120 && velocidad.kmh != null && velocidad.kmh < 3) {
    nav.quietoEnDestino = nav.quietoEnDestino || Date.now();
    if (Date.now() - nav.quietoEnDestino > 25000) {
      nav.quietoEnDestino = 0;
      terminarNavegacion('Llegaste a destino.');
      hablar('Llegaste a destino.', true);
      borrarRuta();
      actualizarTrayecto();
      return;
    }
  } else nav.quietoEnDestino = 0;
  var u = ubicarEnRuta(pos);
  // ¿Te saliste de la ruta?
  var rumboGps = null;   // hacia dónde vas (con las últimas posiciones)
  if (nav.posAnterior && L.latLng(nav.posAnterior).distanceTo(pos) > 8) {
    rumboGps = rumboEntre(L.latLng(nav.posAnterior), L.latLng(pos));
    nav.posAnterior = pos;
  } else if (!nav.posAnterior) nav.posAnterior = pos;
  if (nav.alInicio) {
    if (u.fuera <= NAV.FUERA_DE_RUTA_M) nav.alInicio = null;   // ya salió a la ruta
    else if (L.latLng(pos).distanceTo(nav.alInicio.punto) < nav.alInicio.d0 + 80) {
      nav.fuera = 0;
      // v94: el camión mira hacia donde empieza la ruta (antes quedaba apuntando al norte)
      if (L.latLng(pos).distanceTo(nav.alInicio.punto) > 15) nav.ultimoRumbo = rumboEntre(L.latLng(pos), nav.alInicio.punto);
      mostrarCartelNav(textoDistancia(L.latLng(pos).distanceTo(nav.alInicio.punto)), 'Salí a la calle: la ruta azul empieza ahí.');
      seguirConCamara(pos);
      return;
    } else nav.alInicio = null;   // se fue para otro lado: ahora sí cuenta como fuera de la ruta
  }
  if (u.fuera > NAV.FUERA_DE_RUTA_M) {
    nav.fuera++;
    marcarManiobra(null);   // v95: la flecha del giro ya no sirve
    nav.distProx = null;
    // fuera de la ruta no hay avisos preparados: se mira lo que hay adelante (lo rojo para tu camión)
    var lista = peligrosAdelante(L.latLng(pos), rumboGps), p0 = lista[0];
    var txtP = p0 ? '⛔ A ' + textoDistancia(p0.d) + ': ' + p0.texto : '';
    // una vez por calle (las avenidas vienen en varios pedazos); se puede repetir a los 3 minutos
    p0 = lista.filter(function (x) { return !(Date.now() - (nav.dichos['f' + x.clave] || 0) < 180000); })[0];
    if (p0) {
      nav.dichos['f' + p0.clave] = Date.now();
      hablar('Cuidado. ' + (p0.d < 30 ? 'Acá' : 'A ' + vozDistancia(Math.max(30, p0.d))) + ', ' + p0.voz + '.', true);
    }
    var quieto = nav.posRecalculo && L.latLng(pos).distanceTo(nav.posRecalculo) < 60;   // parado donde ya recalculé
    if (nav.fuera >= NAV.FUERA_VECES && !quieto && Date.now() - nav.ultimoRecalculo > NAV.RECALCULO_CADA_S * 1000) recalcularDesde(pos, rumboGps);
    else mostrarCartelNav('Fuera de la ruta', 'Volvé a la ruta azul o esperá: la recalculo en unos segundos.', txtP);
    // fuera de la ruta el mapa sigue al camión, mirando hacia donde va (según el GPS)
    if (rumboGps != null) nav.ultimoRumbo = rumboGps;
    seguirConCamara(pos);
    return;
  }
  nav.fuera = 0;
  nav.posRecalculo = null;   // v89: si se pierde otra vez en el mismo lugar, recalcula sin esperar
  nav.idx = u.idx;
  nav.recorrido = u.recorrido;   // metros hechos sobre la ruta (para volver a ella si te salís)
  // v94: el camión se dibuja SOBRE la línea azul (el GPS del teléfono erra 5–20 m: quedaba al costado de la ruta)
  var verPos = u.fuera <= NAV.PEGAR_M ? puntoEnRuta(u.recorrido) : pos;
  var verM = u.fuera <= NAV.PEGAR_M ? u.recorrido : null;   // v102
  if (anim.r !== nav.r) pintarRecorrido(u.recorrido);   // v105 (con la animación lo pinta cuadroViaje)
  if (nav.ultimaVuelta && nav.recorrido > nav.ultimaVuelta.hastaM) nav.ultimaVuelta = null;
  if (true) {
    var rumbo = rumboEnRuta(u);
    // solo si cambió algo (si no, el mapa tiembla con cada lectura del GPS)
    if (nav.ultimoRumbo == null || Math.abs((((rumbo - nav.ultimoRumbo) % 360) + 540) % 360 - 180) > 4) {
      nav.ultimoRumbo = rumbo;   // el mapa gira junto con el movimiento (seguirConCamara)
    }
  }
  nav.primera = false;
  nav.reanudado = false;
  var total = nav.acum[nav.acum.length - 1];
  var falta = total - u.recorrido;
  resumenNav(falta);
  // ¿Llegaste?
  if (falta < NAV.LLEGADA_M) {
    terminarNavegacion('Llegaste a destino.');
    hablar('Llegaste a destino.', true);   // v124: después de terminar (terminar corta lo que se estaba diciendo)
    borrarRuta();   // al llegar, la ruta ya no hace falta
    actualizarTrayecto();
    return;
  }
  // Próxima indicación
  var prox = nav.maniobras.filter(function (m) { return m.dist > u.recorrido + 5; })[0];
  var peligro = '';
  var decir = [];   // todo lo que hay que decir en esta posición, en una sola frase
  // Pasos bajos, prohibidos o reportes que vienen adelante
  nav.limite = null;
  nav.avisos.forEach(function (a) {
    var hasta = a.dist - u.recorrido;
    if (hasta < -20 || hasta > (a.antes || NAV.AVISO_PELIGRO_M)) return;   // el clima se avisa antes (a.antes)
    if (a.maxima && (nav.limite == null || a.maxima < nav.limite)) nav.limite = a.maxima;
    if (!peligro) peligro = (a.icono || (a.rojo ? '⛔ ' : '⚠ ')) + 'En ' + textoDistancia(Math.max(0, hasta)) + ': ' + a.texto;
    if (!nav.dichos['a' + a.n]) {
      nav.dichos['a' + a.n] = true;
      decir.push((a.rojo ? 'Cuidado. ' : 'Atención. ') + 'En ' + vozDistancia(Math.max(50, hasta)) + ', ' + (a.voz || a.texto) + '.');
    }
  });
  actualizarTablero(u.recorrido, prox);   // v95: lo que viene, el giro en el mapa, la calle, la máxima
  if (!prox) {
    nav.distProx = null;
    mostrarCartelNav(textoDistancia(falta), 'Seguí hasta el destino', peligro);
    if (decir.length) hablar(decir.join(' '));
    seguirConCamara(verPos, verM);
    return;
  }
  var dist = prox.dist - u.recorrido;
  nav.distProx = prox.llegada ? null : dist;   // v101: para acercar el mapa en el giro
  mostrarCartelNav('En ' + textoDistancia(dist), prox.texto, peligro);
  if (prox.llegada) {
    // del destino se avisa una sola vez; al llegar se dice "Llegaste"
    if (dist <= NAV.PRIMER_AVISO_M && !nav.dichos['b' + prox.n]) {
      nav.dichos['b' + prox.n] = true;
      decir.push('En ' + vozDistancia(dist) + ', llegás a destino' + prox.texto.replace('Llegás a destino', '') + '.');
    }
  } else if (dist <= NAV.ULTIMO_AVISO_M && !nav.dichos['c' + prox.n]) {
    nav.dichos['c' + prox.n] = nav.dichos['b' + prox.n] = true;
    decir.push('Ahora, ' + frase(prox.texto) + '.');
  } else if (dist <= NAV.PRIMER_AVISO_M && !nav.dichos['b' + prox.n]) {
    nav.dichos['b' + prox.n] = true;
    decir.push('En ' + vozDistancia(dist) + ', ' + frase(prox.texto) + '.');
  } else if (dist > 2000 && !nav.dichos['s' + prox.n]) {
    nav.dichos['s' + prox.n] = true;
    decir.push('Seguí por ' + vozDistancia(dist) + '.');
  }
  // los peligros van primero; no se corta lo que se estaba diciendo
  if (decir.length) hablar(decir.join(' '));
  seguirConCamara(verPos, verM);
}



// ===== v97: carriles, carteles de ruta, buscar en el camino, parar en un lugar y avisar en un toque =====
// Pedido del chofer (23/11/2026): "los botones de arriba los aprieto y no hacen nada", "le faltan cosas": carriles y
// carteles, botones grandes para buscar gomería / estación / parador, reportar rápido (como Waze) y más lindo.

// --- Carriles (solo los da TomTom: sectionType=lanes). Se guardan por POSICIÓN (sirven después de unir pedazos) ---
var carriles = { lista: [], vistos: {} };
function anotarCarriles(puntos, secciones) {
  secciones.forEach(function (s) {
    if (!s.lanes || !s.lanes.length || s.startPointIndex == null || s.endPointIndex == null) return;
    var a = puntos[Math.min(s.startPointIndex, puntos.length - 1)], b = puntos[Math.min(s.endPointIndex, puntos.length - 1)];
    var k = a[0].toFixed(5) + ',' + a[1].toFixed(5) + '|' + b[0].toFixed(5) + ',' + b[1].toFixed(5);
    if (carriles.vistos[k]) return;
    carriles.vistos[k] = true;
    carriles.lista.push({ a: a, b: b, lanes: s.lanes.map(function (l) { return { dirs: l.directions || [], sigue: l.follow || null }; }) });
  });
  if (carriles.lista.length > 3000) carriles.lista = carriles.lista.slice(-2000);
}
// Dónde cae un punto sobre la ruta que se está navegando: metros desde la salida y distancia a la línea
function grillaNav() {
  if (nav.grilla && nav.grilla.r === nav.r) return nav.grilla;
  var pts = nav.r.puntos, C = 0.004, celdas = {};
  for (var i = 1; i < pts.length; i++) {
    for (var x = Math.floor(Math.min(pts[i - 1][1], pts[i][1]) / C); x <= Math.floor(Math.max(pts[i - 1][1], pts[i][1]) / C); x++) {
      for (var y = Math.floor(Math.min(pts[i - 1][0], pts[i][0]) / C); y <= Math.floor(Math.max(pts[i - 1][0], pts[i][0]) / C); y++) {
        var k = x + ',' + y;
        if ((celdas[k] || (celdas[k] = [])).length < 400) celdas[k].push(i);
      }
    }
  }
  nav.grilla = { r: nav.r, C: C, celdas: celdas };
  return nav.grilla;
}
function proyectarEnNav(ll) {
  var g = grillaNav(), pts = nav.r.puntos, lat = ll[0] != null ? ll[0] : ll.lat, lng = ll[1] != null ? ll[1] : ll.lng;
  var kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, mejor = { d: Infinity, m: 0 };
  var cx = Math.floor(lng / g.C), cy = Math.floor(lat / g.C), visto = {};
  for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
    (g.celdas[(cx + dx) + ',' + (cy + dy)] || []).forEach(function (i) {
      if (visto[i]) return;
      visto[i] = true;
      var ax = pts[i - 1][1] * kx, ay = pts[i - 1][0] * ky, vx = pts[i][1] * kx - ax, vy = pts[i][0] * ky - ay;
      var L2 = vx * vx + vy * vy, t = L2 ? Math.max(0, Math.min(1, ((lng * kx - ax) * vx + (lat * ky - ay) * vy) / L2)) : 0;
      var d = Math.hypot(ax + t * vx - lng * kx, ay + t * vy - lat * ky);
      if (d < mejor.d) mejor = { d: d, m: nav.acum[i - 1] + t * (nav.acum[i] - nav.acum[i - 1]) };
    });
  }
  return mejor;
}
function mapearCarriles() {
  var res = [];
  carriles.lista.forEach(function (s) {
    var a = proyectarEnNav(s.a), b = proyectarEnNav(s.b);
    if (a.d <= 20 && b.d <= 20 && b.m >= a.m) res.push({ d0: a.m, d1: b.m, lanes: s.lanes });
  });
  return res.sort(function (x, y) { return x.d0 - y.d0; });
}
var FLECHA_CARRIL = { STRAIGHT: 'recto', SLIGHT_RIGHT: 'leveDer', RIGHT: 'der', SHARP_RIGHT: 'der', SLIGHT_LEFT: 'leveIzq',
                      LEFT: 'izq', SHARP_LEFT: 'izq', U_TURN_LEFT: 'vuelta', U_TURN_RIGHT: 'vuelta' };
function htmlCarriles(lanes) {
  return lanes.map(function (l) {
    var d = l.sigue || l.dirs[0] || 'STRAIGHT';
    return '<span class="carril' + (l.sigue ? ' usar' : '') + '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
           FLECHAS_NAV[FLECHA_CARRIL[d] || 'recto'] + '</svg></span>';
  }).join('');
}

// --- Carteles de ruta (verde, como los de las autopistas): número de salida, escudos de ruta y "hacia" ---
function cartelValhalla(s) {
  if (!s) return null;
  function t(x) { return (x || []).map(function (e) { return e.text; }).filter(Boolean); }
  var c = { salida: t(s.exit_number_elements).join(' / '), rutas: t(s.exit_branch_elements),
            hacia: t(s.exit_toward_elements).concat(t(s.exit_name_elements)).join(', ') };
  return c.salida || c.rutas.length || c.hacia ? c : null;
}
// "RN 9", "RP-2", "Ruta Nacional 3", "Ruta Provincial 88" -> escudos
function rutasDeTexto(t) {
  var res = [], visto = {}, m, re = /\b(RN|RP|R\.N\.|R\.P\.|Ruta Nacional|Ruta Provincial|Ruta|AU)\s*(?:N[º°o]\.?\s*)?-?\s*(\d{1,4}[A-Z]?)\b/gi;
  while ((m = re.exec(String(t || '')))) {
    var tipo = /^(RN|R\.N\.|Ruta Nacional)$/i.test(m[1]) ? 'rn' : /^(RP|R\.P\.|Ruta Provincial)$/i.test(m[1]) ? 'rp' : /^AU$/i.test(m[1]) ? 'au' : 'r';
    var k = tipo + m[2].toUpperCase();
    if (!visto[k]) { visto[k] = true; res.push({ tipo: tipo, num: m[2].toUpperCase() }); }
  }
  return res;
}
function escudo(r) {
  return '<span class="escudo ' + r.tipo + '"><small>' + ({ rn: 'RN', rp: 'RP', au: 'AU', r: 'RUTA' }[r.tipo]) + '</small>' + esc(r.num) + '</span>';
}
function htmlCartelVerde(prox) {
  var c = prox.cartel || {}, rutas = [];
  (c.rutas || []).forEach(function (x) { rutas = rutas.concat(rutasDeTexto(x).length ? rutasDeTexto(x) : [{ tipo: 'r', num: String(x) }]); });
  if (!rutas.length) rutas = rutasDeTexto(prox.texto);
  var hacia = c.hacia || '';
  if (!hacia) {
    var m = /\bhacia\s+([^,]+)$/i.exec(prox.texto || '');
    if (m && !/^(el|la)\s+(norte|sur|este|oeste|noreste|noroeste|sudeste|sudoeste|sureste|suroeste)$/i.test(m[1].trim())) hacia = m[1].trim();
  }
  var salida = c.salida || '';
  var deRuta = /salida|autopista|autov[ií]a|ruta|acceso|mantenete|manten[eé]|bifurcaci|incorpor/i.test(prox.texto || '') || c.salida || (c.rutas || []).length;
  if (!deRuta || (!rutas.length && !hacia && !salida)) return '';
  if (!hacia && !salida) return '';   // v103: con solo el escudo el cartel verde quedaba vacío (la ruta ya se lee en la indicación)
  // los escudos ya repetidos en "hacia" no se escriben dos veces
  return '<div class="cartel-verde">' + (salida ? '<span class="cv-salida">SALIDA ' + esc(salida) + '</span>' : '') +
    '<span class="cv-rutas">' + rutas.slice(0, 3).map(escudo).join('') + '</span>' +
    (hacia ? '<span class="cv-hacia">➜ ' + esc(hacia) + '</span>' : '') + '</div>';
}
// "Avenida Juan B. Justo/RP-88" -> escudo RP 88 + "Av. Juan B. Justo"
function htmlCalle(c) {
  var partes = String(c || '').split(/\s*[\/,;]\s*/), rutas = [], nombres = [], largo = '', vistas = {};
  partes.forEach(function (p) {
    var r = rutasDeTexto(p);
    if (r.length && p.replace(/\b(RN|RP|R\.N\.|R\.P\.|Ruta Nacional|Ruta Provincial|Ruta|AU)\s*(N[º°o]\.?\s*)?-?\s*\d{1,4}[A-Z]?\b/gi, '').trim() === '') {
      r.forEach(function (x) { if (!vistas[x.tipo + x.num]) { vistas[x.tipo + x.num] = true; rutas.push(x); } });
      if (!largo && p.length > 6) largo = p;   // "Ruta Nacional 9" (mejor que "RN9" escrito)
    } else if (p) nombres.push(p.replace(/^Avenida\b/i, 'Av.'));
  });
  if (!nombres.length && largo) nombres.push(largo);
  return rutas.slice(0, 2).map(escudo).join('') + (nombres.length ? '<span>' + esc(nombres.join(' · ')) + '</span>' : '');
}

// --- Hoja de abajo para "Buscar en el camino" y "Avisar" ---
function hojaViaje() {
  var h = document.getElementById('hoja-viaje');
  if (h) return h;
  h = document.createElement('div');
  h.id = 'hoja-viaje';
  h.className = 'hoja-viaje-fondo';
  h.hidden = true;
  h.innerHTML = '<div class="hoja-viaje" role="dialog" aria-modal="true" aria-labelledby="hv-titulo">' +
    '<div class="hv-manija" aria-hidden="true"></div><div class="hv-cabeza"><b id="hv-titulo"></b>' +
    '<button type="button" class="hv-cerrar" aria-label="Cerrar">✕</button></div><div class="hv-cuerpo"></div></div>';
  document.body.appendChild(h);
  h.addEventListener('click', function (ev) {
    if (ev.target === h || ev.target.closest('.hv-cerrar')) { cerrarHoja(); return; }
    var b = ev.target.closest('[data-accion]');
    if (!b) return;
    var acc = b.getAttribute('data-accion'), v = b.getAttribute('data-valor');
    if (acc === 'buscar') abrirBuscar(v);
    else if (acc === 'ver') verEnCamino(+v);
    else if (acc === 'parar') pararEnLista(+v);
    else if (acc === 'avisar') avisarRapido(v);
    else if (acc === 'compartir') { cerrarHoja(); compartirViaje(); }   // v124
    else if (acc === 'favorito') guardarFavorito(v);   // v126
  });
  return h;
}
function abrirHoja(titulo, html, clase) {
  var h = hojaViaje();
  h.querySelector('#hv-titulo').textContent = titulo;
  h.querySelector('.hv-cuerpo').innerHTML = html;
  h.querySelector('.hoja-viaje').className = 'hoja-viaje' + (clase ? ' ' + clase : '');
  h.hidden = false;
  document.body.classList.add('hoja-abierta');
}
function cerrarHoja() {
  var h = document.getElementById('hoja-viaje');
  if (h) h.hidden = true;
  document.body.classList.remove('hoja-abierta');
}
document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') cerrarHoja(); });

var BUSCAR_TIPOS = [
  { id: 'combustible', icono: '⛽', nombre: 'Estación', tipos: { combustible: 1 } },
  { id: 'descanso', icono: '☕', nombre: 'Parador', tipos: { parador: 1, estacionamiento: 1 } },
  { id: 'gomeria', icono: '🛞', nombre: 'Gomería', tipos: { gomeria: 1 } },
  { id: 'taller', icono: '🔧', nombre: 'Taller', tipos: { taller: 1 } },
  { id: 'balanza', icono: '⚖️', nombre: 'Balanza', tipos: { balanza: 1 } },
  { id: 'peligros', icono: '⚠️', nombre: 'Peligros', avisos: true }
];
var buscarLista = [];   // lo que se muestra en la hoja (para los botones Ver / Parar acá)
function rutaDelViaje() { return nav.activo ? nav.r : ruta.linea; }
function abrirBuscar(tipoId) {
  var r = rutaDelViaje();
  if (!r) return;
  var tipo = BUSCAR_TIPOS.filter(function (t) { return t.id === tipoId; })[0];
  var hecho = nav.activo ? (nav.recorrido || 0) / 1000 : 0;
  var html = '<div class="hv-tipos">' + BUSCAR_TIPOS.map(function (t) {
    return '<button type="button" class="hv-tipo' + (tipo === t ? ' elegido' : '') + '" data-accion="buscar" data-valor="' + t.id + '">' +
           '<b>' + t.icono + '</b><span>' + t.nombre + '</span></button>';
  }).join('') + '</div>';
  buscarLista = [];
  if (tipo && !tipo.avisos) {
    buscarLista = (r.lugares || []).filter(function (x) { return tipo.tipos[x.l.feature.properties.tipo] && x.km > hecho + 0.1; }).slice(0, 10)
      .map(function (x) {
        var p = x.l.feature.properties, t = LUGAR_POR_ID[p.tipo] || {};
        var extra = [];
        if (p.camiones) extra.push('para camiones');
        var gas = extraGasoil(p);   // v112
        if (gas) extra.push(gas);
        return { l: x.l, ll: x.l.getLatLng(), km: x.km - hecho, nombre: p.nombre || t.uno || 'Lugar', icono: t.icono || tipo.icono, extra: extra.join(' · ') };
      });
    if (!buscarLista.length) {
      html += '<p class="hv-nada">No encontré ' + tipo.nombre.toLowerCase() + 's en lo que falta del camino (a menos de 150 m de la ruta). ' +
              'El mapa puede no tenerlas cargadas.</p>';
    }
  } else if (tipo && tipo.avisos && nav.activo) {
    buscarLista = nav.avisos.filter(function (a) { return a.dist > (nav.recorrido || 0) + 20; })
      .sort(function (a, b) { return a.dist - b.dist; }).slice(0, 10).map(function (a) {
        return { ll: puntoEnRuta(a.dist), km: (a.dist - nav.recorrido) / 1000, nombre: a.texto,
                 icono: a.icono ? a.icono.trim() : a.rojo ? '⛔' : '⚠️', extra: a.rojo ? 'tu camión NO pasa' : '', aviso: true, rojo: a.rojo };
      });
    if (!buscarLista.length) html += '<p class="hv-nada">No hay peligros marcados en lo que falta del camino.</p>';
  } else if (!tipo) {
    html += '<p class="hv-nada">Tocá qué buscás: te muestro los que hay más adelante en tu camino, con los km.</p>';
  }
  html += '<ul class="hv-lista">' + buscarLista.map(function (x, i) {
    return '<li class="' + (x.rojo ? 'rojo' : '') + '"><span class="hv-icono">' + x.icono + '</span><div class="hv-texto"><b>' + esc(x.nombre) + '</b>' +
      '<small>a ' + esc(distanciaChip(x.km)) + (x.extra ? ' · ' + esc(x.extra) : '') + '</small></div>' +
      '<div class="hv-botones"><button type="button" class="hv-ver" data-accion="ver" data-valor="' + i + '">Ver</button>' +
      (x.aviso || !nav.activo ? '' : '<button type="button" class="hv-parar" data-accion="parar" data-valor="' + i + '">Parar acá</button>') +
      '</div></li>';
  }).join('') + '</ul>';
  abrirHoja(tipo ? tipo.icono + ' ' + (tipo.avisos ? 'Peligros en el camino' : tipo.nombre + ' en el camino') : '🔍 Buscar en el camino', html, 'buscar');
}
// Llevar la cámara a un lugar sin cortar la navegación (vuelve sola, o con "Centrar")
function verEnCamino(i) {
  var x = buscarLista[i];
  if (!x) return;
  cerrarHoja();
  if (nav.activo) {
    nav.libre = true;
    botonCentrar.hidden = false;
    clearTimeout(nav.timerLibre);
    nav.timerLibre = setTimeout(function () { volverACentrar(true); }, 25000);
  }
  gl.easeTo({ center: [x.ll.lng, x.ll.lat], zoom: Math.max(gl.getZoom(), 15.5), pitch: 40, duration: 900 });
  if (x.l) setTimeout(function () { abrirCartelLugar(x.l); }, 950);
}
function pararEnLista(i) {
  var x = buscarLista[i];
  if (!x) return;
  cerrarHoja();
  pararEn(x.ll, x.nombre);
}
// Agregar una parada en el camino y rehacer la ruta desde donde estás (sigue navegando)
function pararEn(ll, nombre) {
  if (!nav.activo || !ruta.hasta) return;
  if (ruta.paradas.length >= MAX_PARADAS) { mostrarMensaje('Ya tenés ' + MAX_PARADAS + ' paradas en la ruta.'); ocultarMensajeLuego(4000); return; }
  var cual = agregarParada(true);
  if (!cual) return;
  // va antes de las paradas que todavía no pasaste y quedan más adelante
  var mio = proyectarEnNav(ll).m, otras = ruta.paradas.filter(function (c) { return c !== cual; }), pos = otras.length;
  for (var k = 0; k < otras.length; k++) {
    if (ruta[otras[k]] && !ruta[otras[k]].pasada && proyectarEnNav(ruta[otras[k]].latlng).m > mio) { pos = k; break; }
  }
  otras.splice(pos, 0, cual);
  ruta.paradas = otras;
  var cont = document.getElementById('ruta-paradas'), sig = otras[pos + 1] && document.getElementById('fila-' + otras[pos + 1]);
  if (cont && sig) { cont.insertBefore(document.getElementById('fila-' + cual), sig); cont.insertBefore(document.getElementById('resultados-' + cual), sig); }
  ponerPunto(cual, ll, nombre);
  numerarParadas();
  var aca = nav.ultimaPos || ubicacion.ultima;
  nav.recalculando = true;
  nav.ultimoRecalculo = Date.now();
  mostrarCartelNav('Recalculando...', 'Agrego la parada: ' + nombre);
  hablar('Recalculando la ruta.', true);
  if (aca) {
    marcarParadasPasadas(aca);
    ruta[cual].pasada = false;
    ponerPunto('desde', aca, 'Mi ubicación');
    if (nav.ultimoRumbo != null) ruta.desde.latlng.rumbo = Math.round((nav.ultimoRumbo + 360) % 360);
  }
  recalcularTodo();
}

// --- Avisar en un toque (como Waze): va al formulario de reportes con tu ubicación. Lo ve todo el mundo cuando lo
// aprobás en la planilla (como los otros reportes); vos lo ves enseguida. 5 segundos para deshacer (toque sin querer).
var OTRO_REPORTE = 'El mapa está mal acá (otro)';
var AVISOS_RAPIDOS = [
  { id: 'control', icono: '👮', nombre: 'Control policial', que: OTRO_REPORTE, horas: 3 },
  { id: 'radar_movil', icono: '📸', nombre: 'Radar móvil', que: OTRO_REPORTE, horas: 4 },   // v111
  { id: 'radar', icono: '📷', nombre: 'Radar fijo', que: OTRO_REPORTE, horas: 720 },
  { id: 'accidente', icono: '💥', nombre: 'Accidente', que: OTRO_REPORTE, horas: 3 },
  { id: 'cortada', icono: '🚧', nombre: 'Calle o ruta cortada', que: 'Calle cortada u obra', horas: 24 },
  { id: 'obra', icono: '🦺', nombre: 'Obra en la ruta', que: 'Calle cortada u obra', horas: 72 },
  { id: 'pozo', icono: '🕳️', nombre: 'Pozo o ruta rota', que: OTRO_REPORTE, horas: 168 },
  { id: 'balanza', icono: '⚖️', nombre: 'Balanza / control de peso', que: OTRO_REPORTE, horas: 6 },
  { id: 'puente', icono: '🌉', nombre: 'Puente o paso bajo', que: 'Puente o paso bajo', horas: 720 },
  { id: 'prohibido', icono: '⛔', nombre: 'Prohibido para camiones', que: 'Calle prohibida para camiones', horas: 720 }
];
var CLAVE_MIS_AVISOS = 'mapa-camiones:mis-avisos', CLAVE_AVISOS_PENDIENTES = 'mapa-camiones:avisos-pendientes';
var avisoEnEspera = null;
function abrirAvisar() {
  var aca = (typeof nav !== 'undefined' && nav.ultimaPos) || ubicacion.ultima;
  var html = '<p class="hv-ayuda">' + (aca ? 'Tocá lo que ves <b>acá, donde estás ahora</b>. Lo ven los demás choferes cuando se aprueba.'
                                          : 'Necesito tu ubicación (GPS) para avisar.') + '</p>' +
    '<div class="hv-avisos">' + AVISOS_RAPIDOS.map(function (a) {
      return '<button type="button" class="hv-aviso ' + a.id + '" data-accion="avisar" data-valor="' + a.id + '"' + (aca ? '' : ' disabled') + '>' +
             '<b>' + a.icono + '</b><span>' + a.nombre + '</span></button>';
    }).join('') + '</div>' +
    // v124: mandarle a alguien dónde estás y a qué hora llegás
    '<button type="button" class="hv-compartir" data-accion="compartir">📤 Mandar dónde estoy y a qué hora llego (WhatsApp)</button>';
  abrirHoja('⚠️ Avisar a otros choferes', html, 'avisar');
}
function avisarRapido(id) {
  var a = AVISOS_RAPIDOS.filter(function (x) { return x.id === id; })[0];
  var aca = (typeof nav !== 'undefined' && nav.ultimaPos) || ubicacion.ultima;
  if (!a || !aca) return;
  cerrarHoja();
  if (avisoEnEspera) { clearTimeout(avisoEnEspera.timer); avisoEnEspera = null; }
  var aviso = { id: a.id, lat: +L.latLng(aca).lat.toFixed(5), lng: +L.latLng(aca).lng.toFixed(5), t: Date.now(),
                rumbo: nav && nav.ultimoRumbo != null ? Math.round((nav.ultimoRumbo + 360) % 360) : null,
                kmh: velocidad.kmh != null ? Math.round(velocidad.kmh) : null };
  avisoEnEspera = { aviso: aviso, timer: setTimeout(function () { confirmarAviso(aviso); }, 5000) };
  mostrarTostada('<b>' + a.icono + ' ' + esc(a.nombre) + '</b> Avisando en 5 segundos...', 'Deshacer', function () {
    if (avisoEnEspera) clearTimeout(avisoEnEspera.timer);
    avisoEnEspera = null;
    mostrarTostada('Aviso cancelado.', null, null, 2500);
  }, 5000);
}
function confirmarAviso(aviso) {
  avisoEnEspera = null;
  var mios = (leerGuardado(CLAVE_MIS_AVISOS) || []).concat([aviso]).slice(-50);
  guardar(CLAVE_MIS_AVISOS, mios);
  dibujarReportes();
  enviarAviso(aviso).then(function (ok) {
    var a = AVISOS_RAPIDOS.filter(function (x) { return x.id === aviso.id; })[0];
    mostrarTostada(ok ? '✓ Aviso enviado: ' + esc(a.nombre) + '. ¡Gracias!' : '📶 Sin señal: el aviso se manda solo cuando vuelva.', null, null, 4000);
  });
}
function enviarAviso(aviso) {
  var a = AVISOS_RAPIDOS.filter(function (x) { return x.id === aviso.id; })[0];
  if (!reportesConfig || !a) { guardarPendiente(aviso); return Promise.resolve(false); }
  var c = reportesConfig.campos, d = new Date(aviso.t);
  var datos = new URLSearchParams();
  datos.append(c.que || 'entry.1501759450', a.que);
  datos.append(c.ubicacion, aviso.lat.toFixed(5) + ', ' + aviso.lng.toFixed(5));
  datos.append(c.lugar, 'Aviso rápido desde la navegación');
  datos.append(c.comentario || 'entry.1498323086', 'AVISO RÁPIDO: ' + a.nombre + ' (' + ('0' + d.getDate()).slice(-2) + '/' +
               ('0' + (d.getMonth() + 1)).slice(-2) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) +
               (aviso.rumbo != null ? ', yendo hacia ' + aviso.rumbo + '°' : '') + (aviso.kmh != null ? ', a ' + aviso.kmh + ' km/h' : '') + ')');
  var url = reportesConfig.formulario.replace(/\/viewform.*$/, '/formResponse');
  return fetch(url, { method: 'POST', mode: 'no-cors', body: datos }).then(function () { return true; })
    .catch(function () { guardarPendiente(aviso); return false; });
}
function guardarPendiente(aviso) {
  var p = (leerGuardado(CLAVE_AVISOS_PENDIENTES) || []).filter(function (x) { return x.t !== aviso.t; });
  p.push(aviso);
  guardar(CLAVE_AVISOS_PENDIENTES, p.slice(-20));
}
function mandarPendientes() {
  var p = leerGuardado(CLAVE_AVISOS_PENDIENTES) || [];
  if (!p.length || !reportesConfig || (navigator.onLine === false)) return;
  guardar(CLAVE_AVISOS_PENDIENTES, []);
  p.forEach(function (a) { if (Date.now() - a.t < 48 * 3600000) enviarAviso(a); });
}
window.addEventListener('online', mandarPendientes);
setInterval(mandarPendientes, 120000);
// Mis avisos en el mapa (solo en este teléfono, hasta que se aprueben o se venzan)
function misAvisosVigentes() {
  return (leerGuardado(CLAVE_MIS_AVISOS) || []).filter(function (a) {
    var t = AVISOS_RAPIDOS.filter(function (x) { return x.id === a.id; })[0];
    return t && Date.now() - a.t < t.horas * 3600000;
  });
}
var tostada = { timer: null };
function mostrarTostada(html, boton, alTocar, ms) {
  var el = document.getElementById('tostada');
  if (!el) {
    el = document.createElement('div');
    el.id = 'tostada';
    el.className = 'tostada';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.innerHTML = '<span>' + html + '</span>' + (boton ? '<button type="button">' + esc(boton) + '</button>' : '');
  if (boton) el.querySelector('button').addEventListener('click', function () { el.hidden = true; if (alTocar) alTocar(); });
  el.hidden = false;
  clearTimeout(tostada.timer);
  tostada.timer = setTimeout(function () { el.hidden = true; }, ms || 4000);
}

// --- Botones grandes navegando (a la derecha): Avisar y Buscar ---
(function () {
  var c = document.createElement('div');
  c.id = 'nav-acciones';
  c.className = 'nav-acciones';
  c.innerHTML = '<button type="button" id="nav-avisar" class="nav-accion avisar"><b aria-hidden="true">⚠️</b><span>Avisar</span></button>' +
                '<button type="button" id="nav-buscar" class="nav-accion buscar"><b aria-hidden="true">🔍</b><span>Buscar</span></button>';
  document.body.appendChild(c);
  document.getElementById('nav-avisar').addEventListener('click', abrirAvisar);
  document.getElementById('nav-buscar').addEventListener('click', function () { abrirBuscar(null); });
})();


// ===== v98: relieve, satélite y montañas en 3D (pedido del chofer: "sigue muy vacío el mapa, se puede poner relieve") =====
// - Relieve: sombras de sierras y montañas (capa "hillshade") con la altura del terreno de Mapzen / AWS Terrain Tiles
//   (gratis, sin cuenta; elevation-tiles-prod en S3, formato "terrarium"). Va debajo del agua y de las calles.
// - Satélite: fotos EOxCloudless 2024 (EOX, Copernicus Sentinel-2, 10 m; gratis para uso NO comercial, CC BY-NC-SA 4.0,
//   citando la fuente en el mapa). Va debajo de las calles y los nombres: se ven los campos, los cerros, los ríos.
// - Montañas en 3D al manejar: navegando en zona de sierras o cordillera, el terreno se levanta (setTerrain).
var CLAVE_VISTA_FONDO = 'mapa-camiones:vista-fondo', CLAVE_MONTANAS = 'mapa-camiones:montanas-3d';
var vistaFondo = (function () { var v = leerGuardado(CLAVE_VISTA_FONDO); return /^(relieve|satelite|plano)$/.test(v) ? v : 'relieve'; })();
var montanas3D = leerGuardado(CLAVE_MONTANAS) === true;   // v100: apagadas (trababan el iPhone); se prenden en Qué mostrar
var URL_DEM = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';
var URL_SATELITE = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg';
var terreno = { prendido: false };
function ponerRelieveYSatelite() {
  if (!gl.getSource('openmaptiles') || gl.getSource('relieve-dem')) return;
  var capas = gl.getStyle().layers, agua = null, calles = null;
  capas.forEach(function (l) {
    if (!agua && /^(water|waterway)/.test(l.id)) agua = l.id;
    if (!calles && (/^(aeroway|tunnel|road|highway|bridge|railway|building)/.test(l.id) || l.type === 'symbol')) calles = l.id;
  });
  gl.addSource('relieve-dem', { type: 'raster-dem', tiles: [URL_DEM], tileSize: 256, maxzoom: 11, encoding: 'terrarium' });
  gl.addSource('relieve-3d', { type: 'raster-dem', tiles: [URL_DEM], tileSize: 256, maxzoom: 13, encoding: 'terrarium' });
  gl.addSource('satelite', { type: 'raster', tiles: [URL_SATELITE], tileSize: 256, maxzoom: 15 });
  var noche = !!fondo.oscuro;
  gl.addLayer({ id: 'satelite', type: 'raster', source: 'satelite', layout: { visibility: 'none' },
                paint: { 'raster-saturation': 0.12, 'raster-contrast': 0.06, 'raster-brightness-max': noche ? 0.55 : 1,
                         'raster-fade-duration': 0 } }, calles || undefined);
  gl.addLayer({ id: 'relieve', type: 'hillshade', source: 'relieve-dem', maxzoom: 13.5, layout: { visibility: 'none' },
                paint: { 'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 8, 0.55, 12, 0.4, 15, 0.25],
                         'hillshade-shadow-color': noche ? '#03060c' : '#5a4630',
                         'hillshade-highlight-color': noche ? '#41536f' : '#fffaf0',
                         'hillshade-accent-color': noche ? '#0b1322' : '#6d5a3d' } }, agua || calles || undefined);
  terreno.prendido = false;   // el estilo nuevo viene sin terreno
  ponerVistaFondo();
}
function ponerVistaFondo() {
  if (!gl.getLayer('relieve')) return;
  gl.setLayoutProperty('relieve', 'visibility', vistaFondo === 'relieve' ? 'visible' : 'none');
  gl.setLayoutProperty('satelite', 'visibility', vistaFondo === 'satelite' ? 'visible' : 'none');
  // sobre la foto, los edificios planos tapan menos
  if (gl.getLayer('building')) gl.setPaintProperty('building', 'fill-opacity', vistaFondo === 'satelite' ? 0.35 : 1);
  document.body.classList.toggle('vista-satelite', vistaFondo === 'satelite');
  var pr = document.getElementById('pie-relieve'), ps = document.getElementById('pie-satelite');
  if (pr) pr.hidden = vistaFondo !== 'relieve' && !terreno.prendido;
  if (ps) ps.hidden = vistaFondo !== 'satelite';
}
// Zonas con sierras o montañas (el resto del país es llano: ahí el 3D no suma y gasta batería)
function enSierras(ll) {
  if (!ll) return false;
  var lat = ll.lat, lng = ll.lng;
  return lng < -64.35 ||                                                  // oeste y noroeste: sierras de Córdoba, Cuyo, NOA, Andes
         (lat > -38.4 && lat < -37.5 && lng > -62.7 && lng < -61.3) ||    // Sierra de la Ventana
         (lat > -38.2 && lat < -36.9 && lng > -60.6 && lng < -57.9);      // Tandil y Balcarce
}
function ponerTerreno(pos) {
  if (!gl.getSource('relieve-3d') || !gl.setTerrain) return;
  var quiero = !!(nav.activo && montanas3D && enSierras(pos));
  if (quiero === terreno.prendido) return;
  terreno.prendido = quiero;
  try { gl.setTerrain(quiero ? { source: 'relieve-3d', exaggeration: 1.4 } : null); } catch (e) { terreno.prendido = false; }
  ponerVistaFondo();
}
// créditos al pie
(function () {
  var pie = document.querySelector('.atribucion');
  if (!pie) return;
  var a = document.createElement('span');
  a.id = 'pie-relieve';
  a.innerHTML = ' · Relieve: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen/AWS</a>';
  var b = document.createElement('span');
  b.id = 'pie-satelite';
  b.hidden = true;
  b.innerHTML = ' · <a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless 2024</a> by EOX (Copernicus Sentinel 2024)';
  pie.appendChild(a);
  pie.appendChild(b);
})();
// opciones en "Qué mostrar"
(function () {
  var sel = document.getElementById('vista-mapa'), m3 = document.getElementById('montanas-3d');
  if (sel) {
    sel.value = vistaFondo;
    sel.addEventListener('change', function () { vistaFondo = sel.value; guardar(CLAVE_VISTA_FONDO, vistaFondo); ponerVistaFondo(); });
  }
  if (m3) {
    m3.value = montanas3D ? 'si' : 'no';
    m3.addEventListener('change', function () {
      montanas3D = m3.value === 'si';
      guardar(CLAVE_MONTANAS, montanas3D);
      if (nav.activo) ponerTerreno(nav.ultimaPos ? L.latLng(nav.ultimaPos) : null);
    });
  }
})();


// ===== v103: puentes y peajes en 3D (pedido del chofer: "los puentes que sean como puentes de verdad, tipo 3D, y los
// peajes también, todo más realista"). Solo de cerca (zoom GL ≥ 15): de lejos no se ven y gastarían.
// - Puentes: se toman los tramos marcados como puente del mapa de fondo (OpenMapTiles, brunnel=bridge) que ya están en el
//   teléfono (querySourceFeatures: nada que bajar) y se arma: tablero elevado con rampas en las puntas, barandas a los
//   costados y pilares cada 28 m. Si tu ruta va POR el puente, el tablero es azul (la ruta sigue arriba del puente).
//   Se rearma cada 2,5 s solo si el mapa se movió > 250 m o cambió el zoom.
// - Peajes: datos/peajes.geojson (scripts/descargar_peajes.py): techo de la estación cruzado sobre la ruta (azul con
//   techo blanco), pilares y cabinas abajo. Ícono 💲 para tocarlo (nombre, empresa, formas de pago).
var PUENTES = { zoomMin: 15, alto: 6, tablero: 1.4, baranda: 1.1, cadaPilar: 30, pedazo: 11, cadaMs: 2500, radioM: 700, tope: 3000 };
var ANCHO_PUENTE = { motorway: 13, trunk: 11, primary: 10, secondary: 9, tertiary: 8, minor: 7, service: 5, track: 4,
                     rail: 5, transit: 4.5, path: 3, busway: 7 };
var puentes3d = { firma: '', timer: null };
// Pasar a metros alrededor de un punto y volver
function aMetros(coords) {
  var lng0 = coords[0][0], lat0 = coords[0][1], kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  return { P: coords.map(function (c) { return [(c[0] - lng0) * kx, (c[1] - lat0) * ky]; }),
           vuelta: function (q) { return [lng0 + q[0] / kx, lat0 + q[1] / ky]; } };
}
// Polígono de una línea con un ancho (en metros), entre los metros s0 y s1 de la línea; corrimiento = de costado
function franja(P, ac, s0, s1, ancho, corrimiento) {
  function en(s) {
    var i = 1;
    while (i < P.length - 1 && ac[i] < s) i++;
    var t = Math.max(0, Math.min(1, (s - ac[i - 1]) / ((ac[i] - ac[i - 1]) || 1)));
    var x = P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, y = P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t;
    var dx = P[i][0] - P[i - 1][0], dy = P[i][1] - P[i - 1][1], l = Math.hypot(dx, dy) || 1;
    return { x: x, y: y, nx: -dy / l, ny: dx / l };
  }
  var pts = [en(s0)];
  for (var i = 0; i < P.length; i++) if (ac[i] > s0 && ac[i] < s1) pts.push(en(ac[i]));
  pts.push(en(s1));
  var c = corrimiento || 0, w = ancho / 2, izq = [], der = [];
  pts.forEach(function (q) {
    izq.push([q.x + q.nx * (c + w), q.y + q.ny * (c + w)]);
    der.push([q.x + q.nx * (c - w), q.y + q.ny * (c - w)]);
  });
  var anillo = izq.concat(der.reverse());
  anillo.push(anillo[0]);
  return anillo;
}
function armarPuentes3D() {
  if (!gl.getSource('openmaptiles') || !gl.getSource('puentes3d')) return;
  if (modoLiviano || gl.getZoom() < PUENTES.zoomMin - 0.3) {   // v124: en modo liviano, sin puentes 3D
    if (puentes3d.firma) { puentes3d.firma = ''; ponerDatos('puentes3d', []); }
    return;
  }
  var c = gl.getCenter(), firma = (c.lng / 0.003).toFixed(0) + ',' + (c.lat / 0.003).toFixed(0) + ',' + Math.round(gl.getZoom() * 2) + ',' + (nav.activo ? L.stamp(nav.r) : 0);
  var ckx = 111320 * Math.cos(c.lat * Math.PI / 180);
  function cerca(q) { return Math.hypot((q[0] - c.lng) * ckx, (q[1] - c.lat) * 110540) < PUENTES.radioM; }
  if (firma === puentes3d.firma) return;
  puentes3d.firma = firma;
  var feats;
  try {
    feats = gl.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation', filter: ['==', ['get', 'brunnel'], 'bridge'] });
  } catch (e) { return; }
  var salida = [], visto = {};
  feats.forEach(function (f) {
    var clase = f.properties['class'];
    if (clase === 'ferry' || clase === 'path' && gl.getZoom() < 16) return;
    var lineas = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    lineas.forEach(function (coords) {
      if (coords.length < 2 || salida.length > PUENTES.tope) return;
      if (!coords.some(cerca)) return;   // solo los de cerca (los de lejos, con el mapa inclinado, ni se ven)
      var k = coords[0][0].toFixed(5) + coords[0][1].toFixed(5) + coords[coords.length - 1][0].toFixed(5) + clase;
      if (visto[k]) return;
      visto[k] = true;
      var m = aMetros(coords), P = m.P, ac = [0];
      for (var i = 1; i < P.length; i++) ac.push(ac[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      var largo = ac[ac.length - 1];
      if (largo < 6) return;
      var ancho = ANCHO_PUENTE[clase] || 6;
      // ¿tu ruta va por este puente? (las dos puntas pegadas a la ruta)
      var enRuta = 0;
      if (nav.activo && nav.r) {
        var a = proyectarEnNav([coords[0][1], coords[0][0]]), b = proyectarEnNav([coords[coords.length - 1][1], coords[coords.length - 1][0]]);
        if (a.d < 12 && b.d < 12 && Math.abs(Math.abs(b.m - a.m) - largo) < largo * 0.3 + 10) enRuta = 1;
      }
      // tablero en pedazos: sube en las puntas (rampas) y queda alto en el medio
      var rampa = Math.min(22, largo / 3), n = Math.max(1, Math.ceil(largo / PUENTES.pedazo));
      for (var j = 0; j < n; j++) {
        var s0 = largo * j / n, s1 = largo * (j + 1) / n, sm = (s0 + s1) / 2;
        var h = Math.max(0.4, PUENTES.alto * Math.min(1, sm / rampa, (largo - sm) / rampa));
        var props = { t: 'tablero', ruta: enRuta, b: +h.toFixed(2), h: +(h + PUENTES.tablero).toFixed(2) };
        salida.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [franja(P, ac, s0, s1, ancho).map(m.vuelta)] } });
        [-1, 1].forEach(function (lado) {
          salida.push({ type: 'Feature', properties: { t: 'baranda', b: props.h, h: +(props.h + PUENTES.baranda).toFixed(2) },
                        geometry: { type: 'Polygon', coordinates: [franja(P, ac, s0, s1, 0.5, lado * (ancho / 2 - 0.25)).map(m.vuelta)] } });
        });
        if (j === 0) salida.push({ type: 'Feature', properties: { t: 'sombra' }, geometry: { type: 'Polygon',
          coordinates: [franja(P, ac, 0, largo, ancho + 2, 1.5).map(m.vuelta)] } });
      }
      // pilares
      for (var s = PUENTES.cadaPilar / 2; s < largo - 4; s += PUENTES.cadaPilar) {
        var hp = PUENTES.alto * Math.min(1, s / rampa, (largo - s) / rampa);
        if (hp < 1.5) continue;
        salida.push({ type: 'Feature', properties: { t: 'pilar', b: 0, h: +hp.toFixed(2) },
                      geometry: { type: 'Polygon', coordinates: [franja(P, ac, Math.max(0, s - 0.9), Math.min(largo, s + 0.9), ancho * 0.55).map(m.vuelta)] } });
      }
    });
  });
  ponerDatos('puentes3d', salida);
}
setInterval(function () { if (document.visibilityState === 'visible') armarPuentes3D(); }, PUENTES.cadaMs);

// --- Peajes ---
var peajes = { feats: [] };
fetch('datos/peajes.geojson', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
  if (!d || !d.features) return;
  peajes.feats = d.features;
  armarPeajes3D();
}).catch(function () { /* sin peajes: no pasa nada */ });
// Una estación de peaje: techo cruzado sobre la ruta, pilares en las puntas y cabinas abajo
function armarPeajes3D() {
  if (!peajes.feats.length) return;
  var salida = [], iconos = [];
  peajes.feats.forEach(function (f, i) {
    var c = f.geometry.coordinates, p = f.properties, r = (p.rumbo || 0) * Math.PI / 180;
    iconos.push({ type: 'Feature', geometry: f.geometry, properties: { k: 'p', i: i } });
    if (p.fuente === 'vialidad') return;   // v112: peaje de Vialidad (2017): sin la dirección de la ruta no se dibuja en 3D
    var carriles = Math.max(2, Math.min(12, p.carriles ? p.carriles * 2 : 6));   // las dos manos
    var ancho = carriles * 4 + 6, fondo = 12;
    var lng0 = c[0], lat0 = c[1], kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    var ux = Math.sin(r), uy = Math.cos(r), nx = uy, ny = -ux;   // u = hacia donde va la ruta, n = a lo ancho
    function caja(cu, cn, du, dn, props) {   // rectángulo centrado en (cu, cn), du de largo y dn de ancho (metros)
      var q = [[-du / 2, -dn / 2], [du / 2, -dn / 2], [du / 2, dn / 2], [-du / 2, dn / 2], [-du / 2, -dn / 2]].map(function (e) {
        var a = cu + e[0], b = cn + e[1];
        return [lng0 + (ux * a + nx * b) / kx, lat0 + (uy * a + ny * b) / ky];
      });
      salida.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [q] } });
    }
    caja(0, 0, fondo + 4, ancho + 4, { t: 'p-sombra' });
    caja(0, 0, fondo, ancho, { t: 'p-techo', b: 5.4, h: 6.6 });
    caja(0, 0, fondo - 1.5, ancho - 1.5, { t: 'p-techo-arriba', b: 6.6, h: 6.9 });
    [-1, 1].forEach(function (lado) { caja(0, lado * (ancho / 2 - 0.8), 1.2, 1.2, { t: 'p-pilar', b: 0, h: 5.4 }); });
    for (var k = 0; k <= carriles; k++) {   // islas con cabina entre carril y carril
      var cn = -ancho / 2 + 3 + k * 4;
      if (cn > ancho / 2 - 2) break;
      caja(0, cn, 9, 1.2, { t: 'p-isla', b: 0, h: 0.3 });
      caja(0, cn, 2.6, 1.6, { t: 'p-cabina', b: 0.3, h: 2.9 });
    }
  });
  ponerDatos('peajes3d', salida);
  ponerDatos('peajes', iconos);
}
function abrirCartelPeaje(i) {
  var f = peajes.feats[i];
  if (!f) return;
  var p = f.properties, ll = L.latLng(f.geometry.coordinates[1], f.geometry.coordinates[0]);
  var PAGO = { cash: 'efectivo', credit_cards: 'tarjeta de crédito', debit_cards: 'tarjeta de débito', telepeaje: 'TelePeaje',
               'Telepeaje': 'TelePeaje', TelePASE: 'TelePASE', telepase: 'TelePASE', mercadopago: 'Mercado Pago' };
  var html = '<div class="cartel-tipo">💲 Peaje</div><div class="cartel-valor">' + esc(p.nombre || 'Peaje') + '</div>';
  if (p.ruta || p.ref) html += '<div class="cartel-calle">' + esc([p.ruta, p.ref].filter(Boolean).join(' · ')) + '</div>';
  if (p.operador) html += '<div class="cartel-linea"><b>Lo cobra:</b> ' + esc(p.operador) + '</div>';
  if (p.pago && p.pago.length) html += '<div class="cartel-linea"><b>Se paga con:</b> ' + esc(p.pago.map(function (x) { return PAGO[x] || x; }).join(', ')) + '</div>';
  html += '<div class="cartel-detalle">Para camiones la tarifa depende de los ejes. En la mayoría de los peajes nacionales se paga con TelePASE ' +
          '(sin barrera): verificá antes de salir. Si no querés pagar peajes, en la ruta tocá "Evitar peajes".</div>' +
          (p.fuente === 'vialidad' ?
            '<div class="cartel-linea">⚠ Dato de Vialidad Nacional de 2017: este peaje puede ya no estar (no figura en OpenStreetMap).</div>' +
            '<div class="cartel-fuente">Fuente: Vialidad Nacional / Secretaría de Transporte (datos.gob.ar)</div>' :
          '<div class="cartel-fuente">Fuente: OpenStreetMap · <a href="https://www.openstreetmap.org/' + encodeURI(p.osm || '') +
          '" target="_blank" rel="noopener">ver</a></div>');
  abrirCartel(ll, html);
}
function dibujarPeaje() {   // ícono: círculo azul con el signo $ blanco
  var k = 2, t = 32 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d');
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 4 * k; x.shadowOffsetY = k;
  x.beginPath(); x.arc(t / 2, t / 2, 13 * k, 0, 2 * Math.PI); x.fillStyle = '#ffffff'; x.fill();
  x.shadowColor = 'transparent';
  x.beginPath(); x.arc(t / 2, t / 2, 11 * k, 0, 2 * Math.PI); x.fillStyle = '#1452c9'; x.fill();
  x.fillStyle = '#ffffff'; x.font = 'bold ' + (15 * k) + 'px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('$', t / 2, t / 2 + k);
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}


// ===== v105: PASOS A NIVEL (calle o ruta que cruza las vías del tren). Pedido del chofer el 24/11/2026: "vías de tren
// que cruzan ruta, para avisar que baje la velocidad". Datos: datos/pasos_tren.geojson (scripts/descargar_pasos_tren.py,
// OpenStreetMap, todo el país). En el mapa: la cruz de San Andrés. En la ruta: lista "Pasos a nivel" y, navegando, la
// voz avisa antes de llegar ("paso a nivel, bajá la velocidad"; sin barrera: "...y mirá a los dos lados").
var pasosTren = { lista: [], actualizado: null, grilla: null, pedido: false };
var CELDA_TREN = 0.01;   // ~1 km
function bajarPasosTren() {
  if (pasosTren.pedido) return;
  pasosTren.pedido = true;
  fetch('datos/pasos_tren.geojson', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (d) {
      pasosTren.actualizado = d.actualizado;
      pasosTren.lista = (d.features || []).map(function (f) {
        var c = f.geometry.coordinates;
        return { f: f, latlng: L.latLng(c[1], c[0]) };
      });
      var g = {};
      pasosTren.lista.forEach(function (it, i) {
        var k = Math.floor(it.latlng.lat / CELDA_TREN) + ',' + Math.floor(it.latlng.lng / CELDA_TREN);
        (g[k] = g[k] || []).push(i);
      });
      pasosTren.grilla = g;
      ponerDatos('trenes', pasosTren.lista.map(function (it, i) {
        return { type: 'Feature', geometry: it.f.geometry, properties: { k: 't', i: i } };
      }));
      if (zonasIndice.length) armarPanel();
    })
    .catch(function (e) { pasosTren.pedido = false; console.warn('Sin pasos a nivel:', e); });
}
setTimeout(bajarPasosTren, 1500);

function sinBarrera(p) { return p.barrera === 'no'; }
function nombrePasoTren(p) {
  return 'Paso a nivel' + (sinBarrera(p) ? ' sin barrera' : '') + (p.tranvia ? ' (tranvía)' : '');
}
// Ícono: la cruz de San Andrés (blanca con borde rojo), como el cartel de la ruta
function dibujarCruzTren() {
  var k = 2, t = 32 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d'), m = t / 2, l = 11.5 * k;
  x.lineCap = 'butt';
  function cruz(ancho, color) {
    x.strokeStyle = color; x.lineWidth = ancho;
    x.beginPath(); x.moveTo(m - l, m - l); x.lineTo(m + l, m + l); x.moveTo(m + l, m - l); x.lineTo(m - l, m + l); x.stroke();
  }
  x.shadowColor = 'rgba(0,0,0,0.4)'; x.shadowBlur = 3 * k; x.shadowOffsetY = k;
  cruz(9 * k, '#c62828');
  x.shadowColor = 'transparent';
  cruz(5 * k, '#ffffff');
  x.fillStyle = '#c62828'; x.beginPath(); x.arc(m, m, 1.6 * k, 0, 2 * Math.PI); x.fill();
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}
function armarCartelTren(p) {
  var html = '<div class="cartel-tipo">🚂 ' + esc(nombrePasoTren(p)) + '</div>';
  if (sinBarrera(p)) {
    html += '<div class="veredicto no">SIN BARRERA<small>Frená, mirá a los dos lados y cruzá sin detenerte sobre las vías.</small></div>';
  } else {
    html += '<div class="cartel-valor">' + (p.barrera === 'si' ? 'Con barrera' : 'Barrera: no figura si tiene') + '</div>';
  }
  var hay = [];
  if (p.luces === 'si') hay.push('luces');
  if (p.campana === 'si') hay.push('campana');
  if (p.guarda === 'si') hay.push('guardabarrera');
  if (hay.length) html += '<div class="cartel-linea">Tiene: ' + esc(hay.join(', ')) + '</div>';
  if (p.luces === 'no') html += '<div class="cartel-linea">No tiene luces.</div>';
  if (p.calle) html += '<div class="cartel-calle">' + esc(p.calle) + '</div>';
  if (p.ferro) html += '<div class="cartel-calle">Vía: ' + esc(p.ferro) + '</div>';
  html += '<div class="cartel-linea">Bajá la velocidad. Con camión largo: si del otro lado hay cola, esperá antes de las ' +
          'vías (no te quedes arriba).</div>';
  if (p.fuente === 'vialidad') {   // v112: cruce oficial de ruta nacional que no está en OpenStreetMap
    html += '<div class="cartel-fuente">Fuente: cruces ferroviarios de rutas nacionales, Secretaría de Transporte (datos.gob.ar). ' +
            'No dice si tiene barrera: andá con cuidado.</div>';
    return html;
  }
  html += '<div class="cartel-fuente">Figura en OpenStreetMap: puede faltar algún paso a nivel o no estar el dato de la barrera.</div>';
  html += '<div class="cartel-fuente">Fuente: OpenStreetMap' + (pasosTren.actualizado ? ' (' + fecha(pasosTren.actualizado) + ')' : '') +
          ' · <a href="https://www.openstreetmap.org/' + encodeURI(p.osm) + '" target="_blank" rel="noopener">ver en OpenStreetMap</a></div>';
  return html;
}
function abrirCartelTren(i) {
  var it = pasosTren.lista[i];
  if (!it) return;
  var p = it.f.properties;
  abrirCartel(it.latlng, armarCartelTren(p) + botonReportar(it.latlng, nombrePasoTren(p) + ' (' + p.osm + ')'));
}
// Pasos a nivel POR DONDE PASA la ruta (a ≤ 12 m de la línea: el punto está sobre la calle). Con la grilla de ~1 km
// solo se miran los pasos cerca de cada tramo (en un viaje de 1.000 km hay miles de pasos en el país).
function pasosTrenEnRuta(puntos) {
  if (!pasosTren.grilla || !puntos || puntos.length < 2) return [];
  var lat0 = puntos[0][0] * Math.PI / 180, kx = Math.cos(lat0) * 111320, ky = 110540, maxD = 12;
  var mejor = {};
  for (var i = 1; i < puntos.length; i++) {
    var a = puntos[i - 1], b = puntos[i];
    var la0 = Math.floor((Math.min(a[0], b[0]) - 0.0002) / CELDA_TREN), la1 = Math.floor((Math.max(a[0], b[0]) + 0.0002) / CELDA_TREN);
    var lo0 = Math.floor((Math.min(a[1], b[1]) - 0.0002) / CELDA_TREN), lo1 = Math.floor((Math.max(a[1], b[1]) + 0.0002) / CELDA_TREN);
    if ((la1 - la0 + 1) * (lo1 - lo0 + 1) > 400) continue;   // tramo larguísimo (no pasa: los puntos de ruta van cada pocos metros)
    var ax = a[1] * kx, ay = a[0] * ky, vx = b[1] * kx - ax, vy = b[0] * ky - ay, L2 = vx * vx + vy * vy;
    for (var la = la0; la <= la1; la++) {
      for (var lo = lo0; lo <= lo1; lo++) {
        var celda = pasosTren.grilla[la + ',' + lo];
        if (!celda) continue;
        for (var j = 0; j < celda.length; j++) {
          var it = pasosTren.lista[celda[j]], px = it.latlng.lng * kx, py = it.latlng.lat * ky;
          var t = L2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2)) : 0;
          var d = Math.hypot(ax + t * vx - px, ay + t * vy - py);
          if (d <= maxD && (!mejor[celda[j]] || d < mejor[celda[j]].d)) mejor[celda[j]] = { item: it, i: celda[j], orden: i - 1, t: t, d: d };
        }
      }
    }
  }
  return Object.keys(mejor).map(function (k) { return mejor[k]; })
    .sort(function (a, b) { return a.orden - b.orden || a.t - b.t; });
}

// ===== v108: CURVAS PELIGROSAS (pedido del chofer, 24/11/2026). Se calculan con la forma del camino (no hace falta bajar
// nada): en rutas y autopistas, una curva que gira 35° o más con un radio chico es peligrosa para un camión (vuelco, la
// carga se corre). Velocidad aconsejada: v = raíz(R · g · 0,12) (rozamiento lateral bajo, como para un camión cargado),
// redondeada para abajo a 10 km/h. No se cuentan los giros en esquinas ni las rotondas (a menos de 80 m de una indicación)
// ni las calles de la ciudad (solo tramos de rutas, autopistas, accesos y caminos). Curvas en S (a menos de 150 m) = una.
var CURVAS = { pasoM: 10, ventanaM: 40, anguloMin: 35, velMax: 60, lejosDeGiroM: 80, juntarM: 150, curvatura: 1 / 400 };
var CALLE_DE_RUTA = /(^|[^a-záéíóúñ])(r[np]\s?\d|r\.[np]\.|ruta|au\s?\d|autopista|autov[ií]a|acceso|panamericana|camino|circunvalaci[oó]n|variante|traza|colectora)([^a-záéíóúñ]|$)/i;
function curvasEnRuta(r) {
  var pts = r.puntos, n = pts.length;
  if (n < 3) return [];
  // 1) acumulado en metros y el recorrido cada 10 m
  var acum = [0];
  for (var i = 1; i < n; i++) acum.push(acum[i - 1] + L.latLng(pts[i - 1]).distanceTo(pts[i]));
  var total = acum[n - 1];
  if (total < 300) return [];
  function enM(m) {
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (acum[mid] <= m) lo = mid; else hi = mid; }
    var t = (m - acum[lo]) / ((acum[hi] - acum[lo]) || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t, lo];
  }
  // 2) qué tramos son de ruta (por el nombre de la calle de cada indicación) y dónde están los giros
  var pasos = (r.pasos || []).filter(function (p) { return p.ini != null; }).sort(function (a, b) { return a.ini - b.ini; });
  var giros = pasos.map(function (p) { return acum[Math.min(p.ini, n - 1)]; });
  var tramosRuta = [];
  pasos.forEach(function (p, k) {
    var calle = p.calle || calleDeTexto(p.texto) || '';
    var deRuta = CALLE_DE_RUTA.test(calle) || rutasDeTexto(calle).length > 0;
    if (!deRuta && p.cartel && p.cartel.rutas && p.cartel.rutas.length) deRuta = true;
    if (deRuta) tramosRuta.push([giros[k], k + 1 < giros.length ? giros[k + 1] : total]);
  });
  function esDeRuta(m) { return tramosRuta.some(function (t) { return m >= t[0] && m <= t[1]; }); }
  function cercaDeGiro(m) {
    for (var k = 0; k < giros.length; k++) if (Math.abs(giros[k] - m) < CURVAS.lejosDeGiroM) return true;
    return false;
  }
  // 3) rumbo cada 10 m y cuánto gira en cada pedazo
  var muestras = [], rumbos = [];
  for (var m = 0; m <= total; m += CURVAS.pasoM) muestras.push(enM(m));
  for (i = 0; i < muestras.length - 1; i++) rumbos.push(rumboPuntos(muestras[i], muestras[i + 1]));
  var giro = [];   // giro (grados, + derecha) entre un pedazo de 10 m y el siguiente
  for (i = 0; i < rumbos.length - 1; i++) giro.push(difAngulo(rumbos[i + 1], rumbos[i]));
  // 4) curvas: tramos seguidos donde el camino gira para el mismo lado más que "curvatura" (mirando 40 m)
  var w = Math.round(CURVAS.ventanaM / CURVAS.pasoM), umbral = CURVAS.curvatura * CURVAS.ventanaM * 180 / Math.PI;
  var suave = giro.map(function (g, k) {
    var s = 0;
    for (var j = Math.max(0, k - (w >> 1)); j < Math.min(giro.length, k + (w >> 1) + 1); j++) s += giro[j];
    return s;
  });
  var curvas = [], k0 = null, signo = 0, h = w >> 1;
  function cerrar(k1) {   // la curva va de la muestra k0 a la k1 (se suma el giro de la ventana a cada lado)
    var a0 = Math.max(0, k0 - h), a1 = Math.min(giro.length, k1 + h), angulo = 0;
    for (var j = a0; j < a1; j++) angulo += giro[j];
    var largo = (a1 - a0) * CURVAS.pasoM, mMedio = (k0 + k1) / 2 * CURVAS.pasoM;
    var a = Math.abs(angulo), R = largo / (a * Math.PI / 180);
    var vel = Math.floor(Math.sqrt(R * 9.8 * 0.12) * 3.6 / 10) * 10;
    if (a >= CURVAS.anguloMin && vel <= CURVAS.velMax && esDeRuta(mMedio) && !cercaDeGiro(a0 * CURVAS.pasoM) &&
        !cercaDeGiro(a1 * CURVAS.pasoM) && !cercaDeGiro(mMedio) && mMedio > 150 && mMedio < total - 150) {
      curvas.push({ m: a0 * CURVAS.pasoM, mMedio: mMedio, lado: angulo > 0 ? 'derecha' : 'izquierda', angulo: Math.round(a),
                    radio: Math.round(R), vel: Math.max(20, vel), p: muestras[Math.round((k0 + k1) / 2)] });
    }
  }
  for (i = 0; i < suave.length; i++) {
    var sg = Math.abs(suave[i]) >= umbral ? (suave[i] > 0 ? 1 : -1) : 0;
    if (k0 != null && sg !== signo) { cerrar(i); k0 = null; }
    if (k0 == null && sg !== 0) { k0 = i; signo = sg; }
  }
  if (k0 != null) cerrar(suave.length);
  // 5) curvas en S (seguidas a menos de 150 m) = un solo aviso
  var res = [];
  curvas.forEach(function (c) {
    var u = res[res.length - 1];
    if (u && c.m - u.mFin < CURVAS.juntarM) { u.ese = true; u.vel = Math.min(u.vel, c.vel); u.mFin = c.mMedio + 30; return; }
    c.mFin = c.mMedio + 30;
    res.push(c);
  });
  res.forEach(function (c) {
    var q = enM(c.m);
    c.orden = q[2]; c.t = 0; c.latlng = L.latLng(c.p[0], c.p[1]);
    c.dist = c.m;
    c.texto = (c.ese ? 'Curvas peligrosas' : 'Curva peligrosa a la ' + c.lado) + ': bajá a ' + c.vel + ' km/h';
    c.voz = (c.ese ? 'curvas peligrosas' : 'curva peligrosa a la ' + c.lado) + ', bajá a ' + c.vel;
  });
  return res.slice(0, 200);
}
// Cartel de curva (amarillo, como el de la ruta): rombo con la flecha
function dibujarCurva(lado) {
  var k = 2, t = 32 * k, c = document.createElement('canvas');
  c.width = c.height = t;
  var x = c.getContext('2d'), m = t / 2, r = 13 * k;
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 3 * k; x.shadowOffsetY = k;
  x.beginPath(); x.moveTo(m, m - r); x.lineTo(m + r, m); x.lineTo(m, m + r); x.lineTo(m - r, m); x.closePath();
  x.fillStyle = '#111'; x.fill();
  x.shadowColor = 'transparent';
  var r2 = r - 2 * k;
  x.beginPath(); x.moveTo(m, m - r2); x.lineTo(m + r2, m); x.lineTo(m, m + r2); x.lineTo(m - r2, m); x.closePath();
  x.fillStyle = '#ffc107'; x.fill();
  // flecha curva
  var s = lado === 'izquierda' ? -1 : 1;
  x.strokeStyle = '#111'; x.lineWidth = 2.6 * k; x.lineCap = 'round'; x.lineJoin = 'round';
  x.beginPath(); x.moveTo(m - s * 1 * k, m + 7 * k); x.lineTo(m - s * 1 * k, m + 1 * k);
  x.quadraticCurveTo(m - s * 1 * k, m - 4 * k, m + s * 4 * k, m - 4 * k); x.stroke();
  x.fillStyle = '#111'; x.beginPath();
  x.moveTo(m + s * 7.5 * k, m - 4 * k); x.lineTo(m + s * 3.5 * k, m - 7.5 * k); x.lineTo(m + s * 3.5 * k, m - 0.5 * k); x.closePath(); x.fill();
  return { width: t, height: t, data: new Uint8Array(x.getImageData(0, 0, t, t).data.buffer) };
}
function ponerCurvasEnMapa(r) {
  ponerDatos('curvas', (r && r.curvas || []).map(function (c, i) {
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [c.p[1], c.p[0]] },
             properties: { k: 'cv', i: i, ic: 'ic-curva-' + (c.lado === 'izquierda' ? 'izq' : 'der') } };
  }));
}
function abrirCartelCurva(i) {
  var r = ruta.linea || (nav.activo && nav.r), c = r && r.curvas && r.curvas[i];
  if (!c) return;
  abrirCartel(c.latlng, '<div class="cartel-tipo">⚠️ ' + (c.ese ? 'Curvas peligrosas (en S)' : 'Curva peligrosa a la ' + c.lado) + '</div>' +
    '<div class="cartel-valor">Bajá a ' + c.vel + ' km/h</div>' +
    '<div class="cartel-linea">Gira ' + c.angulo + '° (radio de unos ' + c.radio + ' m). Frená antes de entrar, no adentro de la curva.</div>' +
    '<div class="cartel-fuente">Calculado con la forma del camino: es una ayuda, mirá siempre los carteles de la ruta.</div>');
}

// ===== v105: lo ya recorrido en otro color (pedido del chofer, 24/11/2026: "lo que ya recorrí ponelo en otro color").
// La línea azul queda gris desde la salida hasta el camión. Se hace con 'line-gradient' (un corte en 'line-progress'):
// no hay que rearmar la línea en cada lectura del GPS (en viajes de 1.000 km sería pesado). MapLibre mide line-progress
// en Mercator, así que los metros hechos se pasan a la fracción del largo en Mercator de la misma línea.
var pintado = { r: null, merc: null, frac: -1, t: 0, activo: false };
function mercY(lat) { var s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }
function mercAcum(pts) {
  var a = [0], tot = 0;
  for (var i = 1; i < pts.length; i++) {
    tot += Math.sqrt(Math.pow((pts[i][1] - pts[i - 1][1]) / 360, 2) + Math.pow(mercY(pts[i][0]) - mercY(pts[i - 1][0]), 2));
    a.push(tot);
  }
  return a;
}
function fraccionRecorrida(m) {
  var ac = nav.acum, me = pintado.merc, n = ac.length;
  if (!me || n < 2 || !me[n - 1]) return 0;
  if (m <= 0) return 0;
  if (m >= ac[n - 1]) return 1;
  var lo = 0, hi = n - 1;
  while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (ac[mid] <= m) lo = mid; else hi = mid; }
  var t = (m - ac[lo]) / ((ac[hi] - ac[lo]) || 1);
  return (me[lo] + (me[hi] - me[lo]) * t) / me[n - 1];
}
var COLOR_HECHO = { dia: '#98a2b0', noche: '#56627a' };
function pintarRecorrido(m, forzar) {
  if (!gl.getLayer('ruta-linea')) return;
  if (!nav.activo || !nav.r || m == null) { quitarRecorrido(); return; }
  var ahora = performance.now();
  if (!forzar && ahora - pintado.t < 250) return;
  if (pintado.r !== nav.r || !pintado.merc || pintado.merc.length !== nav.r.puntos.length) {
    pintado.r = nav.r; pintado.merc = mercAcum(nav.r.puntos); forzar = true;
  }
  var f = Math.max(0, Math.min(1, fraccionRecorrida(m)));
  if (!forzar && Math.abs(f - pintado.frac) < 1e-7) return;
  pintado.frac = f; pintado.t = ahora; pintado.activo = true;
  var gris = document.body.classList.contains('mapa-noche') ? COLOR_HECHO.noche : COLOR_HECHO.dia;
  if (f <= 0) f = 1e-9;
  gl.setPaintProperty('ruta-linea', 'line-gradient', ['step', ['line-progress'], gris, f, '#1a6dff']);
  if (gl.getLayer('ruta-centro')) gl.setPaintProperty('ruta-centro', 'line-gradient', ['step', ['line-progress'], 'rgba(159,208,255,0)', f, '#9fd0ff']);
  if (gl.getLayer('ruta-brillo')) gl.setPaintProperty('ruta-brillo', 'line-gradient', ['step', ['line-progress'], 'rgba(47,139,255,0)', f, '#2f8bff']);
}
function quitarRecorrido() {
  pintado.frac = -1; pintado.r = null; pintado.merc = null;
  if (!pintado.activo) return;
  pintado.activo = false;
  ['ruta-linea', 'ruta-centro', 'ruta-brillo'].forEach(function (id) {
    if (gl.getLayer(id)) gl.setPaintProperty(id, 'line-gradient', undefined);
  });
}

// ===== v95: SÚPER MODO VIAJE (pedido del chofer: "que entres más a la pantalla, un súper modo y que tenga más cosas") =====
// Al tocar Ir: cartel "Modo viaje" y la cámara se zambulle hasta el camión; mapa casi acostado con cielo y horizonte.
// Navegando: el próximo giro dibujado sobre la ruta (flecha blanca) y una barra que se llena al acercarte; en el cartel de
// arriba, lo que viene en el camino (estación, parador, gomería, radar o control, peligro) con los km; abajo, la calle por
// donde vas, la máxima para tu camión al lado del velocímetro y una barra con cuánto del viaje hiciste.
var TABLERO = { acercaM: 500, maniobraAntesM: 700, maxKm: 400 };
function mostrarIntroViaje() {
  var viejo = document.getElementById('viaje-intro');
  if (viejo) viejo.remove();
  var d = document.createElement('div');
  d.id = 'viaje-intro';
  d.className = 'viaje-intro';
  d.setAttribute('aria-hidden', 'true');
  var t = document.getElementById('nav-falta-tiempo'), r = document.getElementById('nav-falta-resto');
  d.innerHTML = '<div class="vi-caja"><div class="vi-icono">🚛</div><div class="vi-titulo">Modo viaje</div>' +
    '<div class="vi-dato">' + esc((t && t.textContent) || '') + ' · ' + esc((r && r.textContent) || '') + '</div></div>';
  document.body.appendChild(d);
  setTimeout(function () { d.remove(); }, 2600);
}
// El pedazo de la ruta entre dos distancias (metros desde la salida)
function tramoRuta(m1, m2) {
  var pts = nav.r.puntos, ac = nav.acum, a = puntoEnRuta(m1), b = puntoEnRuta(m2), res = [[a.lng, a.lat]];
  for (var i = 0; i < pts.length; i++) {
    if (ac[i] > m1 && ac[i] < m2) res.push([pts[i][1], pts[i][0]]);
    if (ac[i] >= m2) break;
  }
  res.push([b.lng, b.lat]);
  return res;
}
function marcarManiobra(prox, recorrido) {
  var clave = prox && !prox.llegada && prox.dist - recorrido <= TABLERO.maniobraAntesM ? prox.n : null;
  if (clave === nav.maniobraN) return;
  nav.maniobraN = clave;
  if (clave == null) { ponerDatos('maniobra', []); return; }
  var total = nav.acum[nav.acum.length - 1], m1 = Math.max(0, prox.dist - 45), m2 = Math.min(total, prox.dist + 35);
  var fin = puntoEnRuta(m2), antes = puntoEnRuta(Math.max(m1, m2 - 6)), tramo = tramoRuta(m1, m2);
  var feats = [{ type: 'Feature', properties: { t: 'l' }, geometry: { type: 'LineString', coordinates: tramo } }];
  // v101: flecha 3D (no en la vuelta en U: la figura se cruza sola)
  var f3 = flechaNav('', prox.texto) !== 'vuelta' ? poligonoFlecha(tramo, FLECHA3D.ancho, FLECHA3D.anchoPunta, FLECHA3D.largoPunta, 0) : null;
  var f3b = f3 && poligonoFlecha(tramo, FLECHA3D.ancho + 2 * FLECHA3D.borde, FLECHA3D.anchoPunta + 3 * FLECHA3D.borde,
                                 FLECHA3D.largoPunta + FLECHA3D.borde, FLECHA3D.borde * 1.6);
  if (f3 && f3b) {
    feats.push({ type: 'Feature', properties: { t: 's' }, geometry: f3b });
    feats.push({ type: 'Feature', properties: { t: 'fb' }, geometry: f3b });
    feats.push({ type: 'Feature', properties: { t: 'f' }, geometry: f3 });
  } else {
    feats.push({ type: 'Feature', properties: { t: 'p', rot: rumboEntre(antes, fin) }, geometry: { type: 'Point', coordinates: [fin.lng, fin.lat] } });
  }
  ponerDatos('maniobra', feats);
}
// v101: la flecha del giro como figura (polígono) siguiendo la ruta: cuerpo de "ancho" metros y punta al final.
// coords = [[lng, lat]...] del tramo del giro; "extra" estira la punta hacia adelante (para el borde).
var FLECHA3D = { ancho: 8, anchoPunta: 20, largoPunta: 15, borde: 1.4 };
function poligonoFlecha(coords, ancho, anchoPunta, largoPunta, extra) {
  if (!coords || coords.length < 2) return null;
  var lng0 = coords[0][0], lat0 = coords[0][1], kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, P = [];
  coords.forEach(function (c) {
    var x = (c[0] - lng0) * kx, y = (c[1] - lat0) * ky, u = P[P.length - 1];
    if (!u || Math.hypot(x - u[0], y - u[1]) > 0.8) P.push([x, y]);
  });
  if (P.length < 2) return null;
  var ac = [0], i;
  for (i = 1; i < P.length; i++) ac.push(ac[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  var largo = ac[ac.length - 1];
  if (largo < largoPunta + 8) return null;
  var corte = largo - largoPunta, S = [];
  for (i = 0; i < P.length; i++) {
    if (ac[i] < corte) { S.push(P[i]); continue; }
    var t = (corte - ac[i - 1]) / ((ac[i] - ac[i - 1]) || 1);
    S.push([P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t]);
    break;
  }
  if (S.length < 2) return null;
  var punta = P[P.length - 1], base = S[S.length - 1];
  var dx = punta[0] - base[0], dy = punta[1] - base[1], dl = Math.hypot(dx, dy) || 1, ux = dx / dl, uy = dy / dl;
  punta = [punta[0] + ux * (extra || 0), punta[1] + uy * (extra || 0)];
  function normal(a, b) { var x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; return [-y / l, x / l]; }
  var izq = [], der = [];
  S.forEach(function (q, k) {
    var n;
    if (k === S.length - 1) n = [-uy, ux];   // la unión con la punta, derecha
    else if (k === 0) n = normal(S[0], S[1]);
    else {
      var n1 = normal(S[k - 1], q), n2 = normal(q, S[k + 1]), sx = n1[0] + n2[0], sy = n1[1] + n2[1], sl = Math.hypot(sx, sy) || 1;
      n = [sx / sl, sy / sl];
      var esc = 1 / Math.max(0.55, n[0] * n1[0] + n[1] * n1[1]);   // esquina en ángulo, sin pasarse
      n = [n[0] * esc, n[1] * esc];
    }
    var w = ancho / 2;
    izq.push([q[0] + n[0] * w, q[1] + n[1] * w]);
    der.push([q[0] - n[0] * w, q[1] - n[1] * w]);
  });
  var nx = -uy, ny = ux, h = anchoPunta / 2;
  var anillo = izq.concat([[base[0] + nx * h, base[1] + ny * h], punta, [base[0] - nx * h, base[1] - ny * h]], der.reverse());
  anillo.push(anillo[0]);
  return { type: 'Polygon', coordinates: [anillo.map(function (q) { return [lng0 + q[0] / kx, lat0 + q[1] / ky]; })] };
}
// La calle por donde vas: sale de la última indicación que ya pasaste ("Doblá a la derecha en Avenida Jara")
function calleDeTexto(t) {
  var m = /(?:\ben|\bpor|\bhacia|^Seguí(?: recto)?)\s+((?:la |el )?[A-ZÁÉÍÓÚÑ0-9][^,]*)$/.exec(String(t || ''));
  if (!m) return '';
  var c = m[1].replace(/\s*\(.*$/, '').trim();
  return /^(el|la) (norte|sur|este|oeste|noreste|noroeste|sudeste|sudoeste|sureste|suroeste)$/i.test(c) ? '' : c;
}
function calleActual(recorrido) {
  var pasados = nav.r.pasos.filter(function (p) {
    return p.ini != null && nav.acum[Math.min(p.ini, nav.acum.length - 1)] <= recorrido + 5;
  });
  for (var i = pasados.length - 1; i >= 0 && i >= pasados.length - 3; i--) {
    var c = pasados[i].calle || calleDeTexto(pasados[i].texto);
    if (c) return c;
  }
  return '';
}
function elementoTablero(id, clase, padre) {
  var el = document.getElementById(id);
  if (!el && padre) {
    el = document.createElement('div');
    el.id = id;
    el.className = clase;
    padre.appendChild(el);
  }
  return el;
}
function actualizarTablero(recorrido, prox) {
  var cartel = document.getElementById('nav-cartel'), abajo = document.getElementById('nav-abajo');
  var total = nav.acum[nav.acum.length - 1] || 1, d = prox ? prox.dist - recorrido : Infinity;
  // 1) próximo giro en el mapa y barra de acercamiento
  marcarManiobra(prox, recorrido);
  // 2) cartel verde (salida, escudos de ruta, hacia dónde) — v97
  var verde = elementoTablero('nav-verde', 'nav-verde', cartel);
  if (verde) {
    var hv = prox && !prox.llegada && d <= 2500 ? htmlCartelVerde(prox) : '';
    if (verde.getAttribute('data-html') !== hv) { verde.setAttribute('data-html', hv); verde.innerHTML = hv; }
    verde.hidden = !hv;
  }
  // 3) carriles: los de TomTom si hay; si no, del texto de la indicación ("mantenete a la derecha", "salida...")
  var car = elementoTablero('nav-carriles', 'nav-carriles', cartel);
  if (car) {
    // v103: solo los carriles de ESTE giro (los del giro siguiente confundían: "mantenete a la derecha" y marcaba la izquierda)
    var sec = prox ? (nav.carriles || []).filter(function (x) {
      return recorrido >= x.d0 - 500 && recorrido <= x.d1 && Math.abs(x.d1 - prox.dist) < 150;
    })[0] : null, hc = '';
    if (sec && sec.lanes.length > 1 && sec.lanes.some(function (l) { return l.sigue; })) hc = htmlCarriles(sec.lanes);
    else if (prox && d <= 1200 && /mantenete|manten[eé]|salida|bifurcaci|desv[ií]o|carril|incorpor/i.test(prox.texto) && /(izquierda|derecha)/i.test(prox.texto)) {
      var lado = /izquierda/i.test(prox.texto) ? 'izquierda' : 'derecha';
      hc = '<span class="carril-pista ' + lado + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + FLECHAS_NAV[lado === 'izquierda' ? 'leveIzq' : 'leveDer'] +
           '</svg>Andá por el carril de la ' + lado.toUpperCase() + '</span>';
    }
    if (car.getAttribute('data-html') !== hc) { car.setAttribute('data-html', hc); car.innerHTML = hc; }
    car.hidden = !hc;
  }
  var barra = elementoTablero('nav-acerca', 'nav-acerca', cartel);
  if (barra) {
    var ver = prox && !prox.llegada && d <= TABLERO.acercaM;
    barra.hidden = !ver;
    if (ver) barra.innerHTML = '<i style="width:' + Math.round(Math.max(0, Math.min(1, 1 - d / TABLERO.acercaM)) * 100) + '%"></i>';
  }
  // 4) "Después": si el giro siguiente viene enseguida
  var desp = elementoTablero('nav-despues', 'nav-despues', cartel);
  if (desp) {
    var k = prox ? nav.maniobras.indexOf(prox) : -1, sig = k >= 0 ? nav.maniobras[k + 1] : null, hd = '';
    if (sig && d <= 1500 && sig.dist - prox.dist <= 400) {
      hd = '<span>Después</span><svg viewBox="0 0 24 24" aria-hidden="true">' + FLECHAS_NAV[flechaNav('', sig.texto)] + '</svg>' +
           '<em>' + esc(sig.texto.length > 38 ? sig.texto.slice(0, 36) + '…' : sig.texto) + '</em>';
    }
    if (desp.getAttribute('data-html') !== hd) { desp.setAttribute('data-html', hd); desp.innerHTML = hd; }
    desp.hidden = !hd;
  }
  // 5) lo que viene en el camino: botones (abren "Buscar en el camino") en la barra de abajo
  var caja = document.getElementById('nav-proximos');
  if (caja && caja.parentNode !== abajo && abajo) caja.remove(), caja = null;
  if (!caja && abajo) {
    caja = document.createElement('div');
    caja.id = 'nav-proximos';
    caja.className = 'nav-proximos';
    abajo.insertBefore(caja, abajo.firstChild);
    caja.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-buscar]');
      if (b) abrirBuscar(b.getAttribute('data-buscar'));
    });
  }
  if (caja) {
    var hecho = recorrido / 1000, items = [], lugares = nav.r.lugares || [];
    var primero = function (tipos) {
      return lugares.filter(function (x) { return tipos[x.l.feature.properties.tipo] && x.km > hecho + 0.15 && x.km - hecho < TABLERO.maxKm; })[0];
    };
    BUSCAR_TIPOS.slice(0, 3).forEach(function (t) {
      var x = primero(t.tipos);
      if (x) items.push({ icono: t.icono, km: x.km - hecho, nombre: t.nombre, buscar: t.id, clase: t.id });
    });
    var pel = nav.avisos.filter(function (a) { return a.dist > recorrido + 50; }).sort(function (a, b) { return a.dist - b.dist; })[0];
    if (pel) items.push({ icono: pel.icono ? pel.icono.trim() : pel.rojo ? '⛔' : '⚠️', km: (pel.dist - recorrido) / 1000,
                          nombre: /^ctl/.test(String(pel.n)) ? 'Control' : pel.tren ? 'Tren' : pel.curva ? 'Curva' : pel.rojo ? 'No pasás' : 'Ojo', buscar: 'peligros',
                          clase: pel.rojo ? 'rojo' : /^ctl/.test(String(pel.n)) ? 'control' : 'ojo' });
    var html = items.map(function (it) {
      return '<button type="button" class="np ' + it.clase + '" data-buscar="' + it.buscar + '"><b>' + it.icono + '</b>' +
             '<span><strong>' + esc(distanciaChip(it.km)) + '</strong><small>' + esc(it.nombre) + '</small></span></button>';
    }).join('');
    if (caja.getAttribute('data-html') !== html) { caja.setAttribute('data-html', html); caja.innerHTML = html; }
    caja.hidden = !items.length;
  }
  // 6) la calle por donde vas (con escudo si es una ruta)
  var calle = elementoTablero('nav-calle', 'nav-calle', document.body);
  if (calle) {
    var hcl = htmlCalle(calleActual(recorrido));
    if (calle.getAttribute('data-html') !== hcl) { calle.setAttribute('data-html', hcl); calle.innerHTML = hcl; }
    calle.hidden = !hcl;
  }
  // 7) barra del viaje (cuánto hiciste)
  var prog = elementoTablero('nav-progreso', 'nav-progreso', abajo);
  if (prog) prog.innerHTML = '<i style="width:' + Math.round(Math.min(1, recorrido / total) * 1000) / 10 + '%"></i>';
  // 8) la máxima para tu camión al lado del velocímetro (la del radar que viene, si es menor)
  var vel = document.getElementById('velocimetro');
  if (vel) {
    var max = vel.querySelector('.vel-max');
    if (!max) { max = document.createElement('i'); max.className = 'vel-max'; vel.appendChild(max); }
    var lim = nav.limite || maximaCamion(1000);
    lim = lim && lim < 1000 ? lim : null;
    max.textContent = lim || '';
    max.hidden = !lim;
  }
  // v99: la barra creció o se achicó (aparecieron los botones de "lo que viene"): la calle, el velocímetro y los botones
  // redondos se acomodan arriba de ella (en el iPhone el ResizeObserver no avisaba y quedaba todo encimado)
  var altoBarra = abajo ? Math.round(abajo.getBoundingClientRect().height) : 0;
  if (altoBarra !== nav.altoBarra) { nav.altoBarra = altoBarra; medirHoja(); }
  // los mensajes van debajo del cartel de arriba (abajo tapaban el camión)
  var finCartel = cartel ? Math.round(cartel.getBoundingClientRect().bottom) : 0;
  if (finCartel !== nav.finCartel) { nav.finCartel = finCartel; document.documentElement.style.setProperty('--fin-cartel', finCartel + 'px'); }
}
// "600 m", "1,2 km", "38 km" (cortito: entra en los botoncitos)
function distanciaChip(km) {
  if (km < 0.95) return Math.max(50, Math.round(km * 20) * 50) + ' m';
  if (km < 9.95) return (Math.round(km * 10) / 10).toFixed(1).replace('.', ',') + ' km';
  return Math.round(km) + ' km';
}
function limpiarTablero() {
  nav.maniobraN = undefined;
  nav.altoBarra = nav.finCartel = null;   // v99: en la próxima navegación se vuelven a medir
  ponerDatos('maniobra', []);
  cerrarHoja();
  ['nav-acerca', 'nav-proximos', 'nav-calle', 'nav-verde', 'nav-carriles', 'nav-despues'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) { el.hidden = true; el.removeAttribute('data-html'); }
  });
  var prog = document.getElementById('nav-progreso');
  if (prog) prog.innerHTML = '';
  var max = document.querySelector('#velocimetro .vel-max');
  if (max) max.hidden = true;
}

// La cámara sigue al camión: en un solo movimiento suave se corre y (con "rumbo arriba") gira hacia donde vas.
// El camión queda más abajo del centro, así se ve más de lo que viene (como Google Maps).
// "Modo viaje" (pedido del chofer, 20/11/2026: "que se acerque y se ponga como navegador, como hace Maps"):
// mapa inclinado (VIAJE.inclinacion), de cerca, girando hacia donde vas y con una flecha en vez del punto azul.
// El zoom depende de la velocidad: en la ciudad más cerca, en la ruta un poco más lejos para ver lo que viene.
// v124: MODO LIVIANO (Qué mostrar → "Si el mapa se traba al manejar"): menos inclinado (se dibuja mucho menos mapa), sin
// edificios ni puentes en 3D y la cámara a la mitad de cuadros por segundo. Por defecto apagado.
var CLAVE_LIVIANO = 'mapa-camiones:liviano';
var modoLiviano = leerGuardado(CLAVE_LIVIANO) === true;
function inclinacionViaje() { return modoLiviano ? 38 : VIAJE.inclinacion; }
(function () {
  var sel = document.getElementById('modo-liviano');
  if (!sel) return;
  sel.value = modoLiviano ? 'si' : 'no';
  sel.addEventListener('change', function () {
    modoLiviano = sel.value === 'si';
    guardar(CLAVE_LIVIANO, modoLiviano);
    if (nav.activo) { ponerModoViaje(true); if (nav.ultimaPos) seguirConCamara(nav.ultimaPos); }
    mostrarMensaje(modoLiviano ? 'Modo liviano prendido: al manejar, menos 3D y más fluido.' : 'Modo liviano apagado.');
    ocultarMensajeLuego(3000);
  });
})();
var VIAJE = { inclinacion: 58, vuelo: 2200 };   // v100: 58° (con 68° se trababa: bajaba y dibujaba mapa hasta el horizonte)
function zoomDeViaje() {
  var kmh = velocidad.kmh;
  var z = kmh == null || kmh < 35 ? 17 : kmh < 70 ? 16.4 : 15.8;
  // v101: llegando a un giro (a menos de 220 m, no en la ruta a toda velocidad) el mapa se acerca para ver bien la esquina
  if (nav.distProx != null && nav.distProx < 220 && (kmh == null || kmh < 60)) z = Math.max(z, 17.4);
  return Math.max(10, Math.min(18, z + (nav.zoomExtra || 0)));   // v104: + y − del chofer
}
// v94: el camión se mueve suave, al mismo tiempo y con el mismo tiempo que la cámara (antes saltaba a la posición nueva y
// la cámara llegaba después: se lo veía temblar y torcerse en la pantalla). Al tocar Ir se pone de una sobre la ruta.
var camionAnim = { raf: 0, fin: 0 };
function moverCamion(pos, rot, dur) {
  var m = ubicacion.punto;
  if (!m) return;
  var ll = m.getLngLat(), r0 = m.getRotation();
  var de = { lng: ll.lng, lat: ll.lat, rot: r0 };
  var a = { lng: pos.lng, lat: pos.lat, rot: rot == null ? r0 : r0 + ((((rot - r0) % 360) + 540) % 360 - 180) };
  if (L.latLng(ll.lat, ll.lng).distanceTo(pos) > 400) dur = 0;   // salto grande (GPS que vuelve): directo
  pararCamion();
  var t0 = Date.now();
  function poner(t) {
    m.setLngLat([de.lng + (a.lng - de.lng) * t, de.lat + (a.lat - de.lat) * t]);
    m.setRotation(de.rot + (a.rot - de.rot) * t);
  }
  function paso() {
    var t = dur ? Math.min(1, (Date.now() - t0) / dur) : 1;
    poner(t);
    if (t < 1) camionAnim.raf = requestAnimationFrame(paso);
  }
  paso();
  if (dur) camionAnim.fin = setTimeout(function () { cancelAnimationFrame(camionAnim.raf); poner(1); }, dur + 150);
}
function pararCamion() {
  cancelAnimationFrame(camionAnim.raf);
  clearTimeout(camionAnim.fin);
}
function seguirConCamara(pos, m) {
  ponerTerreno(pos);   // v98: montañas en 3D si estás en zona de sierras
  if (m != null && nav.r && animarEnRuta(m, pos)) return;   // v102: el camión va POR la ruta, doblando con las curvas
  cancelAnimationFrame(anim.raf); anim.raf = 0; anim.mDisp = null;   // fuera de la ruta: como antes
  acopladoDerecho();
  // el camión (flecha) va al mismo ritmo que la cámara; con el mapa suelto (botón Centrar), igual se mueve
  moverCamion(pos, nav.ultimoRumbo, nav.libre ? 400 : nav.primeraCamara ? 0 : 900);
  if (nav.libre) return;   // el chofer está mirando otra parte del mapa (botón "Centrar")
  ponerMargenViaje();
  var o = { center: [pos.lng, pos.lat], duration: 900, easing: function (t) { return t; }, pitch: inclinacionViaje() };
  // siempre se dice el giro: con "rumbo arriba" apagado, 0 (si no, un giro al norte a medias quedaba torcido)
  o.bearing = nav.rumbo ? (nav.ultimoRumbo != null ? nav.ultimoRumbo : gl.getBearing()) : 0;
  var z = zoomDeViaje();
  if (Math.abs(gl.getZoom() - z) > 0.25) o.zoom = z;
  if (nav.primeraCamara) {   // v95: al tocar "Ir": la cámara se zambulle desde arriba hasta el camión (como en una película)
    nav.primeraCamara = false;
    o.duration = VIAJE.vuelo;
    delete o.easing;
    o.zoom = z;
    o.curve = 1.5;
    o.essential = true;
    nav.volandoHasta = Date.now() + VIAJE.vuelo;
    gl.flyTo(o);
    return;
  }
  if (Date.now() < (nav.volandoHasta || 0)) return;   // no cortar el vuelo de entrada (el camión igual se mueve)
  gl.easeTo(o);
}


// ===== v102: el camión avanza POR la ruta y dobla con las curvas (pedido del chofer con captura: en la curva el camión
// quedaba derecho y el acoplado se salía de la línea). Antes iba en línea recta de una lectura del GPS a la otra (1 s) y la
// cámara hacía lo mismo. Ahora, entre lecturas, el camión recorre la ruta metro a metro (cuadro a cuadro): la cabina mira
// para donde va la ruta ahí mismo y el acoplado sigue detrás (articulado: mira la ruta 3–16 m atrás). La cámara lo sigue
// cuadro a cuadro y gira suave hacia la ruta 60 m adelante. Si el GPS no está sobre la ruta, se mueve como antes.
var anim = { raf: 0 };
var dedosEnMapa = { n: 0 };
['touchstart', 'touchend', 'touchcancel'].forEach(function (t) {
  gl.getCanvasContainer().addEventListener(t, function (e) { dedosEnMapa.n = e.touches ? e.touches.length : 0; dedosEnMapa.t = Date.now(); },
                                           { capture: true, passive: true });
});
function ponerMargenViaje() {
  // el camión más abajo del centro (14% de la pantalla): el centro del mapa se corre con un margen arriba
  var alto = Math.round(gl.getContainer().clientHeight * 0.28);
  if (anim.margen !== alto) { anim.margen = alto; gl.setPadding({ top: alto, bottom: 0, left: 0, right: 0 }); }
}
function sacarMargenViaje() { anim.margen = null; gl.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); }
function difAngulo(a, b) { return ((((a - b) % 360) + 540) % 360) - 180; }   // a - b, entre -180 y 180
function acopladoDerecho() {
  var a = ubicacion.punto && ubicacion.punto.getElement().querySelector('.cam-acoplado');
  if (a) a.style.transform = '';
}
function animarEnRuta(m, pos) {
  var marca = ubicacion.punto;
  if (!marca) return false;
  pararCamion();   // que no lo mueva también la animación de antes (fuera de la ruta)
  ponerMargenViaje();
  var ahora = performance.now();
  if (anim.r !== nav.r || anim.mDisp == null || m - anim.mDisp > 400 || m < anim.mDisp - 15 || nav.primeraCamara) {
    anim.r = nav.r; anim.mDisp = anim.m0 = anim.m1 = m; anim.t0 = ahora; anim.dur = 0; anim.bCam = null; anim.z = null;
    anim.largoPx = null;   // v104: se vuelve a medir (puede haber cambiado el dibujo del camión)
    if (nav.primeraCamara) {   // al tocar "Ir": la cámara se zambulle hasta el camión (como en una película)
      nav.primeraCamara = false;
      var total = nav.acum[nav.acum.length - 1], p = puntoEnRuta(m);
      var b = nav.rumbo ? rumboEntre(p, puntoEnRuta(Math.min(total, m + 60))) : 0;
      nav.volandoHasta = Date.now() + VIAJE.vuelo;
      anim.bCam = b;
      gl.flyTo({ center: [p.lng, p.lat], zoom: zoomDeViaje(), bearing: b, pitch: inclinacionViaje(), duration: VIAJE.vuelo,
                 curve: 1.5, essential: true });
    }
  } else {
    var entre = anim.tUlt ? ahora - anim.tUlt : 1000;
    anim.m0 = anim.mDisp;
    anim.m1 = Math.max(m, anim.mDisp);   // el GPS que salta un poco para atrás no lo hace retroceder (mucho para atrás: se acomoda de una)
    anim.t0 = ahora;
    anim.dur = Math.max(500, Math.min(2000, entre));   // llega justo cuando viene la lectura siguiente: movimiento continuo
  }
  anim.tUlt = ahora;
  if (!anim.raf) anim.raf = requestAnimationFrame(cuadroViaje);
  return true;
}
function cuadroViaje() {
  anim.raf = 0;
  if (!nav.activo || anim.r !== nav.r || !ubicacion.punto) return;
  var ahora = performance.now(), t = anim.dur ? Math.min(1, (ahora - anim.t0) / anim.dur) : 1;
  // v124: en modo liviano, un cuadro sí y uno no (la mitad de trabajo)
  if (modoLiviano && anim.tLiviano && ahora - anim.tLiviano < 28 && t < 1) { anim.raf = requestAnimationFrame(cuadroViaje); return; }
  anim.tLiviano = ahora;
  var mc = anim.m0 + (anim.m1 - anim.m0) * t, total = nav.acum[nav.acum.length - 1];
  anim.mDisp = mc;
  pintarRecorrido(mc);   // v105: lo recorrido en gris, justo hasta el camión
  var p = puntoEnRuta(mc);
  // v104: metros de mapa por pixel del dibujo (el camión está acostado sobre el mapa, así que se mide en el plano del mapa)
  var mpp = 40075016.686 * Math.cos(p.lat * Math.PI / 180) / (512 * Math.pow(2, gl.getZoom()));
  if (!anim.largoPx) anim.largoPx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--acoplado-largo')) || 51;
  var mEnganche = mc - 9.6 * mpp;                   // quinta rueda: 9,6 px detrás del centro de la cabina
  var mCola = mEnganche - anim.largoPx * mpp;       // la cola del acoplado, sobre la ruta
  var bCab = rumboEntre(puntoEnRuta(Math.max(0, mEnganche)), puntoEnRuta(Math.min(total, mc + 7 * mpp)));
  var marca = ubicacion.punto, el = marca.getElement();
  marca.setLngLat([p.lng, p.lat]);
  marca.setRotation(bCab);
  var aco = el.querySelector('.cam-acoplado');
  if (aco) {
    var gira = 0;
    if (dibujoCamion.tipo !== 'chasis' && mEnganche > 2) {
      var bAco = rumboEntre(puntoEnRuta(Math.max(0, mCola)), puntoEnRuta(mEnganche));
      gira = Math.max(-80, Math.min(80, difAngulo(bAco, bCab)));
    }
    aco.style.transform = gira ? 'rotate(' + gira.toFixed(1) + 'deg)' : '';
  }
  nav.ultimoRumbo = bCab;
  var sigue = t < 1 && anim.m1 > anim.m0 + 0.05;   // v124: parado (semáforo) no se redibuja 60 veces por segundo
  // v124: con un dedo apoyado en el mapa la cámara no se mueve sola (cada movimiento cortaba el gesto: andando casi no se
  // podía arrastrar ni acercar con los dedos)
  if (dedosEnMapa.n && Date.now() - (dedosEnMapa.t || 0) > 8000) dedosEnMapa.n = 0;   // (por si se perdió un "levantó el dedo")
  if (!nav.libre && !dedosEnMapa.n && Date.now() >= (nav.volandoHasta || 0)) {
    var dt = anim.tCuadro ? Math.min(0.1, (ahora - anim.tCuadro) / 1000) : 0.016;
    var objetivo = nav.rumbo ? rumboEntre(p, puntoEnRuta(Math.min(total, mc + 60))) : 0;
    if (anim.bCam == null) anim.bCam = gl.getBearing();
    var dif = difAngulo(objetivo, anim.bCam);
    anim.bCam += dif * Math.min(1, dt * 2.5);
    var zObj = zoomDeViaje();
    if (anim.z == null) anim.z = gl.getZoom();
    anim.z += (zObj - anim.z) * Math.min(1, dt * 1.5);
    gl.jumpTo({ center: [p.lng, p.lat], bearing: anim.bCam, zoom: anim.z, pitch: inclinacionViaje() });
    if (Math.abs(dif) > 0.3 || Math.abs(zObj - anim.z) > 0.01) sigue = true;   // la cámara todavía se está acomodando
  }
  anim.tCuadro = sigue ? ahora : null;
  if (sigue) anim.raf = requestAnimationFrame(cuadroViaje);
}

// Lo que hay adelante (hasta 150 m) donde tu camión NO pasa, del más cercano al más lejano (uno por calle).
// Se usa estando fuera de la ruta.
// Sin rumbo (parado o recién empezado) mira alrededor, hasta 60 m.
function peligrosAdelante(pos, rumbo) {
  var MAX = rumbo == null ? 60 : 150;
  var caja = pos.toBounds(MAX * 2.2), kx = Math.cos(pos.lat * Math.PI / 180) * 111320, ky = 110540, porClave = {};
  function xy(ll) { return [(ll.lng - pos.lng) * kx, (ll.lat - pos.lat) * ky]; }
  function considerar(ll, d, l, p) {
    if (d > MAX) return;
    if (rumbo != null && d > 25) {   // tiene que estar adelante (no atrás ni muy al costado)
      var dif = Math.abs((((rumboEntre(pos, ll) - rumbo) % 360) + 540) % 360 - 180);
      if (dif > 40) return;
    }
    var k = p.calle ? p.capa + ':' + p.calle : L.stamp(l);
    if (!porClave[k] || d < porClave[k].d) porClave[k] = { d: d, l: l, p: p, clave: k };
  }
  Object.keys(grupos).forEach(function (id) {
    if (id === 'sin_salida' || !grupos[id]) return;
    grupos[id].eachLayer(function (l) {
      var p = l.feature.properties;
      if (evaluar(p).estado !== 'no') return;
      if (l.getLatLng) { var q = l.getLatLng(); if (caja.contains(q)) considerar(q, pos.distanceTo(q), l, p); return; }
      if (!caja.intersects(l.getBounds())) return;
      if (l.feature.geometry.type === 'Polygon') {   // zona prohibida: ¿estás adentro?
        if (dentroDeAnillo([pos.lng, pos.lat], l.feature.geometry.coordinates[0])) considerar(pos, 0, l, p);
        return;
      }
      var partes = l.getLatLngs();
      if (partes.length && !Array.isArray(partes[0])) partes = [partes];
      partes.forEach(function (linea) {
        for (var k = 1; k < linea.length; k++) {
          var a = xy(linea[k - 1]), b = xy(linea[k]), vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
          var t = L2 ? Math.max(0, Math.min(1, -(a[0] * vx + a[1] * vy) / L2)) : 0;
          var cx = a[0] + t * vx, cy = a[1] + t * vy;
          considerar(L.latLng(pos.lat + cy / ky, pos.lng + cx / kx), Math.hypot(cx, cy), l, p);
        }
      });
    });
  });
  return Object.keys(porClave).map(function (k) { return porClave[k]; })
    .sort(function (a, b) { return a.d - b.d; })
    .map(function (m) {
      var p = m.p;
      var que = p.capa === 'barrera' || p.capa === 'obra' || p.capa === 'corte' || p.norma ? p.titulo : textoValor(p);
      return { d: Math.round(m.d), clave: m.clave, texto: que + (p.calle && !p.norma ? ' — ' + p.calle : ''),
               voz: String(que).replace(/^./, function (c) { return c.toLowerCase(); }) + (p.calle && !p.norma ? ' en ' + p.calle : '') +
                    '. Tu camión no pasa' };
    });
}
function rumboEntre(a, b) {
  var y = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), x = b.lat - a.lat;
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// v76: en un viaje largo, si te salís de la ruta no se recalcula todo el viaje (10–20 s): se busca cómo volver a la
// ruta unos km más adelante (1–3 s) y se sigue con el resto como estaba. Si eso falla o pasa por algo rojo, todo.
var VOLVER_A_LA_RUTA_M = 8000;
function volverALaRuta(pos, rumboGps) {
  var r = nav.r, total = nav.acum[nav.acum.length - 1], hecho = nav.recorrido || 0;
  // v81 (el chofer: "que busque el camino y no vaya cambiando, a no ser que esté cortado"): antes solo con más de
  // 40 km por delante; si no, se armaba un camino nuevo desde cero (y podía ser otro). Ahora siempre se vuelve a la
  // misma ruta, un poco más adelante (8 km, o menos si falta poco). Se cambia de camino solo si el de antes pasa por algo
  // rojo (un corte en vivo, por ejemplo): eso lo revisa recalcularDesde.
  var falta = total - hecho;
  if (!r || falta < 1500) return Promise.reject(new Error('cerca del final'));
  var adelante = Math.min(VOLVER_A_LA_RUTA_M, Math.max(1000, falta * 0.4));
  var j = nav.acum.findIndex(function (d) { return d >= hecho + adelante; });
  if (j < 1 || j >= r.puntos.length - 2) return Promise.reject(new Error('cerca del final'));
  var pendientes = paradasElegidas().filter(function (pa) {
    var k = 0, mejor = Infinity;
    r.puntos.forEach(function (q, n) { var d = pa.latlng.distanceTo(q); if (d < mejor) { mejor = d; k = n; } });
    return nav.acum[k] >= hecho - 200 && k <= j + 1;
  });
  if (pendientes.length) return Promise.reject(new Error('hay una parada antes'));
  var destino = conRumbo(r.puntos, j), desde = L.latLng(pos);
  if (rumboGps != null) desde.rumbo = Math.round(rumboGps);   // hacia donde va el camión (no lo manda a dar la vuelta)
  return cargarZonasEn(L.latLngBounds([desde, destino]).pad(0.2)).then(function () {
    return calcularTramo(desde, destino, null, false);
  }).then(function (caminos) {
    var t = elegirOpciones(caminos)[0];
    if (!t || rojosEsquivables(t.avisos)) throw new Error('el camino para volver pasa por algo rojo');
    var corrida = t.puntos.length - (j + 1);
    var kmVuelta = t.km;
    var c = {
      servicio: t.servicio, largo: r.largo,
      puntos: t.puntos.concat(r.puntos.slice(j + 1)),
      pasos: t.pasos.slice(0, -1).concat(r.pasos.filter(function (p) { return p.ini != null && p.ini >= j; })
        .map(function (p) { return Object.assign({}, p, { ini: p.ini + corrida }); })),
      km: t.km + (total - nav.acum[j]) / 1000,
      segundos: t.segundos + (r.segundos || 0) * (total - nav.acum[j]) / total,
      vueltas: t.vueltas + r.pasos.filter(function (p) { return p.ini != null && p.ini >= j && p.vuelta; }).length,
      kmChicas: null, esquivados: (r.esquivados || 0) + (t.esquivados || 0)
    };
    c.avisos = revisarRuta(c.puntos, c.pasos);
    c.rojos = c.avisos.filter(function (x) { return x.rojo; }).length;
    c.sinRevisar = zonasSinCargarEnRutas([c.puntos]);
    c.kmVuelta = kmVuelta;
    return c;
  });
}
function recalcularDesde(pos, rumboGps) {
  if (!ruta.hasta) return;
  nav.ultimoRecalculo = Date.now();
  // v124: sin señal no se puede recalcular: antes cada 30 s decía "Recalculando la ruta" y fallaba
  if (navigator.onLine === false) {
    mostrarCartelNav('Fuera de la ruta', 'Sin señal: no puedo buscar otro camino. Volvé a la ruta azul.');
    if (!nav.dijoSinSenal) { nav.dijoSinSenal = true; hablar('Recalculando la ruta.', true); }
    return;
  }
  nav.dijoSinSenal = false;
  nav.recalculando = true;
  mostrarCartelNav('Recalculando...', 'Te saliste de la ruta. Busco otra desde donde estás.');
  hablar('Recalculando la ruta.', true);
  marcarParadasPasadas(pos);
  ponerPunto('desde', pos, 'Mi ubicación');
  if (rumboGps != null) ruta.desde.latlng.rumbo = Math.round(rumboGps);   // que no lo mande a dar la vuelta en U
  nav.posRecalculo = L.latLng(pos);
  var sesion = nav.sesion;
  // v82: si ya lo mandé de vuelta a la ruta hace menos de 4 min y se volvió a salir, el chofer eligió ir por otro lado
  // (conoce el camino, hay un corte que no figura...): no insistir con la ruta de antes, buscar una nueva desde ahí.
  // (y solo si de verdad se movió: más de 300 m desde donde lo mandé de vuelta)
  // v124: si todavía no se sabe en qué parte de la ruta estás (viaje guardado que se retoma parado en una estación, o volver
  // de otra app lejos de la ruta), "volver a la ruta" apuntaba al km 8 de la SALIDA: mandaba para atrás. Ruta nueva completa.
  if (nav.reanudado || (nav.ultimaVuelta && Date.now() - nav.ultimaVuelta.t < 240000 && L.latLng(pos).distanceTo(nav.ultimaVuelta.pos) > 300)) {
    nav.ultimaVuelta = null;
    nav.reanudado = false;
    recalcularTodo();
    return;
  }
  volverALaRuta(pos, rumboGps).then(function (c) {
    if (!nav.activo || nav.sesion !== sesion) { nav.recalculando = false; return; }
    if (c.rojos > (nav.r.rojos || 0)) throw new Error('quedó peor');
    nav.recalculando = false;
    nav.ultimaVuelta = { t: Date.now(), pos: L.latLng(pos), hastaM: (c.kmVuelta || 0) * 1000 };
    ruta.opciones = [c];
    mostrarRuta(0, true);
    ruta.esRecalculo = true;
    empezarNavegacion(c);
  }).catch(function (e) {
    if (!nav.activo || nav.sesion !== sesion) { nav.recalculando = false; return; }
    console.warn('Recalculo rápido no:', e.message);
    recalcularTodo();
  });
}
function recalcularTodo() {
  ruta.alTerminarCalculo = function (ok) {
    nav.recalculando = false;
    if (!nav.activo) return;   // el chofer terminó la navegación mientras recalculaba
    if (ok && ruta.opciones) { ruta.esRecalculo = true; empezarNavegacion(ruta.opciones[0]); }
    else mostrarCartelNav('Sin ruta nueva', 'No pude recalcular (¿sin señal?). Lo vuelvo a intentar en unos segundos.');
  };
  calcularRuta();
}

mapa.on('locationfound', function (e) { if (nav.activo) seguirNavegacion(e.latlng); });

function ponerVozBoton() {
  var b = document.getElementById('nav-voz');
  b.textContent = nav.voz ? '🔊' : '🔇';
  b.setAttribute('aria-label', nav.voz ? 'Apagar la voz' : 'Prender la voz');
}
if (document.getElementById('nav-cartel')) {
  // "Salir": termina la navegación y vuelve a la tarjeta de la ruta (ahí está "▶ Ir" y "✕ Cancelar ruta")
  document.getElementById('nav-terminar').addEventListener('click', function () {
    terminarNavegacion('Navegación terminada. Para sacar la ruta, tocá ✕ Cancelar.');
    if (ruta.opciones) { abrirPanelRuta(true); modoResultado(true); }
  });
  if (document.getElementById('nav-rumbo')) {
    document.getElementById('nav-rumbo').addEventListener('click', function () { cambiarRumbo(!nav.rumbo); });
  }
  document.getElementById('nav-voz').addEventListener('click', function () {
    nav.voz = !nav.voz;
    guardar('mapa-camiones:voz', nav.voz);
    if (!nav.voz && window.speechSynthesis) window.speechSynthesis.cancel();
    ponerVozBoton();
    if (nav.voz) hablar('Voz prendida.', true);
  });
}

// ===== Ayuda ("?") =====
(function () {
  var ventanaAyuda = document.getElementById('ventana-ayuda');
  if (!ventanaAyuda) return;
  function abrir(si) { ventanaAyuda.hidden = !si; }
  document.getElementById('btn-ayuda').addEventListener('click', function () { abrirPanel(false); abrirPanelRuta(false); abrir(true); });
  var bVoz = document.getElementById('btn-probar-voz');
  if (bVoz) bVoz.addEventListener('click', function () { abrirPanel(false); probarVoz(); });
  // qué voz usar: la grabada (suena con el iPhone en silencio) o la del teléfono (dice los nombres de las calles)
  var selNoche = document.getElementById('mapa-noche');
  if (selNoche) {
    selNoche.value = modoNoche;
    selNoche.addEventListener('change', function () {
      modoNoche = selNoche.value;
      try { localStorage.setItem(CLAVE_NOCHE, JSON.stringify(modoNoche)); } catch (e) { /* sin lugar: no se recuerda */ }
      revisarNoche();
      ponerBotonDiaNoche();
    });
  }
  var selMotor = document.getElementById('voz-motor');
  if (selMotor) {
    // v108: una sola lista: Elena / Tomás / Daniela (grabadas) o la del teléfono
    selMotor.value = voz.motor === 'telefono' ? 'telefono' : voz.grabada;
    selMotor.addEventListener('change', function () {
      if (selMotor.value === 'telefono') voz.motor = 'telefono';
      else { voz.motor = 'grabada'; voz.grabada = selMotor.value; guardar('mapa-camiones:voz-grabada', voz.grabada); }
      guardar('mapa-camiones:voz-motor', voz.motor);
      probarVoz();   // que la escuche enseguida
    });
  }
  document.getElementById('cerrar-ayuda').addEventListener('click', function () { abrir(false); });
  ventanaAyuda.addEventListener('click', function (ev) { if (ev.target === ventanaAyuda) abrir(false); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') abrir(false); });
})();

// ===== 11. App instalable y uso sin señal =====
// sw.js guarda la página, los datos y los pedazos del mapa que ya se miraron.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('Sin modo sin señal:', e.message); });
    // En la primera visita la página se bajó antes de que el service worker existiera: se guarda ahora
    // lo que hace falta para abrir sin señal (código, estilos, índice de zonas y las zonas ya vistas)
    navigator.serviceWorker.ready.then(function () {
      // v124: se vuelven a pedir (ahora pasan por el service worker, que los guarda donde corresponde). Antes se
      // guardaban a mano en "el último caché", elegido por orden alfabético (v9 quedaba después de v12).
      var archivos = ['./', 'datos/zonas.json'];
      zonasCargadas.forEach(function (z) {
        ['archivo', 'normas', 'obstaculos'].forEach(function (k) { if (z.zona[k]) archivos.push('datos/' + z.zona[k]); });
      });
      try {
        if (sessionStorage.getItem('mapa-camiones:primera-guardada')) return;
        sessionStorage.setItem('mapa-camiones:primera-guardada', '1');
      } catch (e) { return; }
      archivos.forEach(function (u, i) { setTimeout(function () { fetch(u).catch(function () {}); }, 3000 + i * 300); });
    });
  });
}
window.addEventListener('offline', function () {
  mostrarMensaje('Sin señal: ves lo que ya estaba guardado. Las rutas y la búsqueda de direcciones necesitan internet.');
});
window.addEventListener('online', function () {
  if (/^Sin señal/.test(document.getElementById('mensaje').textContent)) ocultarMensaje();
});

// ===== Tocar el mapa: cartel de lo que hay ahí (íconos primero; después lo rojo, lo amarillo, lo gris) =====
// Se mira un cuadrado alrededor del dedo (las líneas finas se tocan fácil). Va al final: así los otros usos del
// toque (elegir un punto de la ruta) se fijan antes.
gl.on('click', function (e) {
  if (Date.now() - menuToque.ultimo < 800) return;   // fue un dedo apretado: ya se abrió su cartel
  if (e._l && e._l.tomado) return;
  var habiaCartel = !!cartel;
  var pt = e.point;
  function buscar(capas, t) {
    var hay = capas.filter(function (id) { return gl.getLayer(id); });
    return hay.length ? gl.queryRenderedFeatures([[pt.x - t, pt.y - t], [pt.x + t, pt.y + t]], { layers: hay }) : [];
  }
  // v107: tocar la letra (o la línea gris) de otra opción de ruta = elegir esa
  if (!nav.activo && ruta.opciones && ruta.opciones.length > 1) {
    var op = buscar(['ruta-letras'], 20);
    if (!op.length) op = buscar(['ruta-alt'], 10);
    if (op.length && ruta.opciones[+op[0].properties.i]) { mostrarRuta(+op[0].properties.i, true); return; }
  }
  var iconos = buscar(['reportes', 'controles', 'radares', 'radares-lejos', 'lugares', 'lugares-lejos', 'peajes-icono', 'trenes', 'curvas'], 18);
  if (iconos.length) {
    // el más cercano al dedo (antes ganaba siempre el control o el reporte aunque el lugar estuviera más cerca)
    var lejos = function (f) {
      var c = f.geometry.coordinates, s = gl.project(c);
      return (s.x - pt.x) * (s.x - pt.x) + (s.y - pt.y) * (s.y - pt.y);
    };
    iconos.sort(function (a, b) { return lejos(a) - lejos(b); });
    var q = iconos[0].properties;
    if (q.k === 'p') abrirCartelPeaje(q.i);   // v103
    else if (q.k === 't') abrirCartelTren(q.i);   // v105
    else if (q.k === 'cv') abrirCartelCurva(q.i);   // v108
    else if (q.k === 'l' && lugarPorId[q.id]) abrirCartelLugar(lugarPorId[q.id]);
    else if (q.k === 'c' && controles.lista[q.i]) abrirCartelControl(controles.lista[q.i]);
    else if (q.k === 'r' && reportePorId[q.id]) abrirCartel(reportePorId[q.id].getLatLng(), armarCartelReporte(reportePorId[q.id].feature.properties));
    return;
  }
  // v117: un negocio del mapa de fondo (McDonald's, farmacia, banco...): cartel con "Ir hasta acá"
  var capasPoi = ((gl.getStyle() || {}).layers || []).filter(function (l) { return l['source-layer'] === 'poi' && l.type === 'symbol'; })
                                             .map(function (l) { return l.id; });
  var negocio = buscar(['negocios', 'negocios-otros'], 18)[0] ||   // v123: los de Overture
                buscar(capasPoi, 16).filter(function (f) { return f.properties.name && f.geometry.type === 'Point'; })[0];
  if (negocio) { abrirCartelNegocio(negocio); return; }
  // las zonas prohibidas (polígonos) van al final: si no, adentro de una zona cualquier toque abría la zona
  // y no se podían abrir las calles ni los puntos que hay adentro
  var r = buscar(['r-puntos', 'r-sin-salida', 'r-rojo', 'r-rojo-ag', 'r-amarillo', 'r-amarillo-punteado', 'r-gris'], 14);
  if (!r.length) {   // v91: tramo con restricción por feriado
    var fe = buscar(['feriado'], 14)[0];
    var fx = fe && feriados.lista[fe.properties.i];
    if (fx && fx.tramos[fe.properties.k]) { abrirCartel(aLatLng(e.lngLat), armarCartelFeriado(fx, fx.tramos[fe.properties.k])); return; }
  }
  if (!r.length) r = buscar(['r-zona-borde'], 14);
  // tocar adentro de la zona (sin nada más cerca) abre la zona, salvo que haya un cartel abierto: ese toque es para cerrarlo
  if (!r.length && !habiaCartel) r = buscar(['r-zona', 'r-agrupada'], 2);
  if (!r.length) { cerrarCartel(); return; }   // tocar donde no hay nada: cierra el cartel abierto
  var normales = r.filter(function (f) { return f.properties.zg == null; });
  if (!normales.length) { abrirCartelAgrupada(r[0].properties.zg, aLatLng(e.lngLat)); return; }
  r = normales;
  var orden = { no: 0, sin_dato: 1, si: 2, aviso: 3 };
  r.sort(function (a, b) {
    return (orden[a.properties.e] - orden[b.properties.e]) || ((a.layer.type === 'circle' ? 0 : 1) - (b.layer.type === 'circle' ? 0 : 1));
  });
  var l = restrPorId[r[0].properties.id];
  if (l) abrirCartelRestriccion(l, l.getLatLng ? l.getLatLng() : aLatLng(e.lngLat));
});

// ===== v117: TOCAR UN NEGOCIO DEL MAPA Y IR (pedido del chofer, 24/11/2026: "que pueda tocar en el mapa, ponele un Mac, y
// pueda ir"). Los negocios que dibuja el mapa de fondo (OpenStreetMap) traen nombre, clase y subclase.
var TIPOS_NEGOCIO = { fast_food: 'Comida rápida', restaurant: 'Restaurante', cafe: 'Café', bar: 'Bar', fuel: 'Estación de servicio',
                      pharmacy: 'Farmacia', hospital: 'Hospital', clinic: 'Clínica', doctors: 'Consultorio', bank: 'Banco', atm: 'Cajero',
                      supermarket: 'Supermercado', convenience: 'Almacén', hotel: 'Hotel', motel: 'Motel', hostel: 'Hostel',
                      police: 'Policía', car_repair: 'Taller', tyres: 'Gomería', car_wash: 'Lavadero', parking: 'Estacionamiento',
                      hardware: 'Ferretería', bakery: 'Panadería', butcher: 'Carnicería', ice_cream: 'Heladería', school: 'Escuela',
                      place_of_worship: 'Iglesia', post_office: 'Correo', townhall: 'Municipalidad', bus: 'Parada de colectivo',
                      bus_station: 'Terminal de ómnibus', railway: 'Estación de tren', rail: 'Estación de tren', park: 'Plaza o parque' };
function abrirCartelNegocio(f) {
  var p = f.properties, c = f.geometry.coordinates, ll = L.latLng(c[1], c[0]);
  var sub = p.subclass || p.class || '';
  var caja = document.createElement('div');
  var tipo = p.ov ? tipoOverture(p.cat)[3] : (TIPOS_NEGOCIO[sub] || TIPOS_NEGOCIO[p.class] || '');
  var d = ubicacion.ultima ? L.latLng(ubicacion.ultima).distanceTo(ll) : null;
  caja.innerHTML = '<div class="cartel-tipo">' + (p.ov ? iconoOverture(p.cat) : iconoNegocio(sub)).trim() + ' ' + esc(tipo || 'Lugar') + '</div>' +
    '<div class="cartel-valor">' + esc(p.name) + '</div>' + (p.dir ? '<div class="cartel-calle">' + esc(p.dir) + '</div>' : '') +
    (d != null ? '<div class="cartel-calle">A ' + esc(textoDistancia(d)) + ' de vos (en línea recta)</div>' : '');
  var ir = document.createElement('button');
  ir.type = 'button';
  ir.className = 'cartel-boton';
  // navegando: se agrega como parada (no se pierde el destino); si no, es el destino
  ir.textContent = nav.activo ? '⛳ Parar acá en el camino' : '🧭 Ir hasta acá';
  ir.addEventListener('click', function () {
    cerrarCartel();
    var nombre = p.name;
    if (nav.activo) { pararEn(ll, nombre); return; }
    ponerPunto('hasta', ll, nombre);   // antes de abrir el panel: así no se pone a buscar otra cosa
    abrirPanelRuta(true);
    elegirPunto('hasta', ll, nombre);
  });
  caja.appendChild(ir);
  var gFav = document.createElement('button');   // v126
  gFav.type = 'button';
  gFav.className = 'cartel-boton-chico';
  gFav.textContent = '⭐ Guardar este lugar';
  gFav.addEventListener('click', function () { cerrarCartel(); ofrecerGuardarFavorito(ll, p.name + (p.dir ? ', ' + p.dir : '')); });
  caja.appendChild(gFav);
  var mas = document.createElement('div');
  mas.innerHTML = '<a class="cartel-boton fotos" target="_blank" rel="noopener" href="https://www.google.com/maps/search/' +
    encodeURIComponent(p.name) + '/@' + c[1] + ',' + c[0] + ',18z">Ver fotos, horario y opiniones (Google)</a>' +
    botonReportar(ll, 'Negocio del mapa: ' + p.name + ' (¿cerró o está mal?)') +
    '<div class="cartel-fuente">Dato de ' + (p.ov ? 'Overture Maps (Meta, Microsoft y otros)' : 'OpenStreetMap') +
    ': puede estar desactualizado. Si cerró, avisá con "Reportar".</div>';
  caja.appendChild(mas);
  abrirCartel(ll, caja);
}

// ===== Navegando: si el chofer mueve el mapa con el dedo, deja de seguirlo y aparece "Centrar" (como Google Maps).
// Tocarlo (o esperar 12 s sin tocar el mapa) vuelve a seguir al camión.
var botonCentrar = document.createElement('button');
botonCentrar.type = 'button';
botonCentrar.className = 'boton-centrar';
botonCentrar.hidden = true;
botonCentrar.innerHTML = '<span aria-hidden="true">➤</span> Centrar';
document.body.appendChild(botonCentrar);
botonCentrar.addEventListener('click', function () { volverACentrar(true); });
function volverACentrar(mover) {
  clearTimeout(nav.timerLibre);
  nav.libre = false;
  anim.bCam = null; anim.z = null;   // v102: la cámara arranca desde donde la dejó el chofer
  botonCentrar.hidden = true;
  if (mover && nav.activo && nav.ultimaPos) seguirConCamara(nav.ultimaPos);
}
function soltarCamara(e) {
  if (!nav.activo || !e || !e.originalEvent) return;   // solo si lo movió el chofer (no la cámara sola)
  nav.libre = true;
  botonCentrar.hidden = false;
  clearTimeout(nav.timerLibre);
  nav.timerLibre = setTimeout(function () { volverACentrar(true); }, 12000);
}
gl.on('dragstart', soltarCamara);
gl.on('zoomstart', soltarCamara);
gl.on('rotatestart', soltarCamara);
// mientras sigue tocando el mapa, se corre la espera
gl.on('moveend', function (e) {
  if (nav.libre && e && e.originalEvent) {
    clearTimeout(nav.timerLibre);
    nav.timerLibre = setTimeout(function () { volverACentrar(true); }, 12000);
  }
});
