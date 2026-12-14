/* Dock de la compu (bocetos/menu-dock-y-hoy.html): el riel va abajo al centro (dock.css) y cada botón muestra un globo
   al pasar el mouse o llegar con Tab. El globo dice el nombre, el atajo y, en una segunda línea, lo que hay (pendientes,
   reunión, uso). Los botones llevan `data-globo` (su clave en DETALLE) y su `title` de siempre, que acá se guarda en
   `data-titulo` para que no aparezca también el cartelito del navegador. En el celular no hay globos: queda el `title`. */
window.App = window.App || {};
App.Dock = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var globo = null, actual = null, reloj = null;
  var ESPERA = 300;   // ms apoyado antes de mostrar el primero; pasar al de al lado con uno abierto lo cambia al instante

  function activo() { return !App.movil && !App.angosto(); }
  var plural = function (n, uno, varios) { return App.plural(n, uno, varios); };
  function juntar(partes) { return partes.filter(Boolean).join(' · '); }

  /* la segunda línea de cada botón: lo que hay ahora; [texto, resaltado] o solo texto */
  var DETALLE = {
    nuevo: function () { return 'Charla, reunión, tarea o flujo'; },
    /* el mismo número que la Bandeja y Hoy (parte.js cuantos); abajo, de qué son */
    bandeja: function () {
      var P = App.Parte || {}, n = P.cuantos ? P.cuantos() : 0, leer = P.paraLeer ? P.paraLeer() : 0;
      var per = App.Permisos && App.Permisos.cuantos ? App.Permisos.cuantos() : 0;
      if (!n) return leer ? [plural(leer, 'cosa para leer', 'cosas para leer')] : 'Todo al día · tu agenda';
      return [plural(n, 'te espera', 'te esperan'), juntar([per ? plural(per, 'permiso', 'permisos') : null, leer ? plural(leer, 'para leer', 'para leer') : null])];
    },
    equipo: function () {
      var r = App.E && App.E.reunion, reu = r && (r.estado === 'en_curso' || r.estado === 'esperando');
      var n = Object.keys((App.E && App.E.actividad) || {}).length;
      var trab = n ? plural(n, 'trabajando', 'trabajando') : null;
      var sl = App.dom && App.dom.equipo ? App.dom.equipo.querySelectorAll('.persona.con-aviso').length : 0;
      var sinLeer = sl ? plural(sl, 'charla sin leer', 'charlas sin leer') : null;
      if (reu) return [r.estado === 'en_curso' ? 'Reunión en curso' : 'Reunión: te esperan', juntar([sinLeer, trab])];
      if (sinLeer) return [sinLeer, trab];
      return trab ? [trab] : 'Charlas, reuniones y departamentos';
    },
    archivos: function () { return 'Carpeta, biblioteca y lo que sabe la oficina'; },
    hablar: function () { var sa = App.secretaria && App.secretaria(); return sa ? 'La charla con ' + sa.nombre + ': ella reparte' : 'La charla con la oficina'; },
    hecho: function () { var n = App.Entregables && App.Entregables.sinRevisar ? App.Entregables.sinRevisar() : 0; return n ? [n === 1 ? '1 sin revisar' : n + ' sin revisar'] : 'Todo lo que salió de la oficina'; },
    trabajo: function () {
      var b = App.dom && App.dom.navTar;
      if (b && !b.classList.contains('oculto') && b.textContent) {
        return b.classList.contains('aviso') ? [b.title || plural(+b.textContent, 'cosa te espera', 'cosas te esperan')] : ['Hay tareas corriendo'];
      }
      return 'Proyectos, asuntos, tareas y flujos';
    },
    secretaria: function () { return 'Secretaría · tocá para abrir la charla, mantené para grabar'; },
    uso: function (el) { return (el.getAttribute('data-titulo') || '').replace(/^Uso de Claude:?\s*/, '') || 'Cuánto usaste del plan'; },
    buscar: function () { return 'Personas, charlas, archivos y acciones'; },
    ajustes: function () { return App.Actualizacion && App.Actualizacion.nuevos() ? ['Hay una versión nueva'] : null; }
  };
  var TITULO = { uso: 'Uso de Claude' };

  /* «Bandeja (⌘1)» → nombre y atajo */
  function partir(t) {
    var m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(t || '');
    return m ? { nombre: m[1], atajo: m[2] } : { nombre: t || '', atajo: '' };
  }
  function guardarTitulo(el) {
    var t = el.getAttribute('title');
    if (t) { el.setAttribute('data-titulo', t); el.removeAttribute('title'); if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', t); }
  }

  function contenido(el) {
    guardarTitulo(el);
    var clave = el.getAttribute('data-globo');
    var p = partir(el.getAttribute('data-titulo'));
    var tit = TITULO[clave];
    var nombre = typeof tit === 'function' ? tit() : tit || p.nombre.replace(/…$/, '');
    var det = DETALLE[clave] ? DETALLE[clave](el) : null;
    var linea = null;
    if (Array.isArray(det)) {
      var fuerte = det[0], resto = det.slice(1).filter(Boolean).join(' · ');
      linea = h('small', fuerte ? h('em', fuerte) : null, fuerte && resto ? ' · ' : null, resto || null);
    } else if (det) linea = h('small', det);
    return [h('b', h('span', nombre), p.atajo ? h('kbd', p.atajo) : null), linea];
  }

  function crear() {
    if (globo) return globo;
    globo = h('div.globo-dock', { role: 'tooltip', id: 'globo-dock' });
    document.body.appendChild(globo);
    return globo;
  }
  function mostrar(el) {
    if (!el.isConnected) return;
    var g = crear();
    App.add(App.vaciar(g), contenido(el));
    el.setAttribute('aria-describedby', 'globo-dock');
    actual = el;
    g.classList.add('visible');
    ubicar(el);
  }
  /* arriba del botón, centrado; se corre para no salirse de la pantalla y la flechita sigue apuntando al botón.
     Sin la oficina pixel el riel es la barra lateral (dock.css): el globo va a la derecha del botón. */
  function ubicar(el) {
    var r = el.getBoundingClientRect(), g = globo, ancho = g.offsetWidth, alto = g.offsetHeight;
    var costado = document.documentElement.classList.contains('sin-pixel');
    g.classList.toggle('al-costado', costado);
    if (costado) {
      var y = Math.max(8, Math.min(window.innerHeight - alto - 8, r.top + r.height / 2 - alto / 2));
      g.style.left = Math.round(r.right + 12) + 'px';
      g.style.top = Math.round(y) + 'px';
      g.style.setProperty('--flecha', Math.round(r.top + r.height / 2 - y) + 'px');
      return;
    }
    var cx = r.left + r.width / 2, x = Math.max(8, Math.min(window.innerWidth - ancho - 8, cx - ancho / 2));
    g.style.left = Math.round(x) + 'px';
    g.style.top = Math.round(r.top - alto - 12) + 'px';
    g.style.setProperty('--flecha', Math.round(cx - x) + 'px');
  }
  function esconder() {
    clearTimeout(reloj); reloj = null;
    if (actual) actual.removeAttribute('aria-describedby');
    actual = null;
    if (globo) globo.classList.remove('visible');
  }
  function boton(t) { return t && t.closest ? t.closest('.riel [data-globo]') : null; }

  function entrar(el, ya) {
    if (!activo() || !el || el === actual) return;
    guardarTitulo(el);
    clearTimeout(reloj);
    if (ya || actual) { mostrar(el); return; }
    reloj = setTimeout(function () { mostrar(el); }, ESPERA);
  }
  function salir(desde, hacia) {
    if (boton(hacia)) return;   // se pasa al de al lado: lo resuelve entrar()
    if (!desde) return;
    esconder();
  }

  document.addEventListener('pointerover', function (ev) { if (ev.pointerType === 'touch') return; var el = boton(ev.target); if (el) entrar(el); });
  document.addEventListener('pointerout', function (ev) { var el = boton(ev.target); if (el) salir(el, ev.relatedTarget); });
  document.addEventListener('focusin', function (ev) { var el = boton(ev.target); if (el && el.matches(':focus-visible')) entrar(el, true); });
  document.addEventListener('focusout', function (ev) { var el = boton(ev.target); if (el) salir(el, ev.relatedTarget); });
  /* tocar el botón abre su menú o su sección: el globo se va para no taparlo */
  document.addEventListener('pointerdown', function (ev) { if (boton(ev.target)) esconder(); }, true);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') esconder(); });
  window.addEventListener('resize', esconder);
  window.addEventListener('blur', esconder);
  /* con el globo abierto, si cambia lo que dice (llega una entrega, empieza una reunión) se pone al día */
  if (App.on) ['actividad', 'uso'].forEach(function (ev) { App.on(ev, function () { if (actual) mostrar(actual); }); });

  return { activo: activo };
})();
