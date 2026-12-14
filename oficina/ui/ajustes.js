/* Ajustes de la oficina (docs/plan-creador-flujos.md §9 y §12): hojas «Reglas de la oficina» y «Conectores».
   Reglas: lista editable que se guarda entera con PUT /api/reglas. Conectores: agrupados por origen; los de la oficina
   (WhatsApp, Instagram) y lo que detectó claude en claude.ai, con la tabla agente × servidor con Leer y Actuar (cada check
   asigna todas las herramientas de ese tipo). */
window.App = window.App || {};
/* ¿Hay una versión nueva? (solo la versión web: GET /api/actualizacion, que corre `git fetch`). Se pregunta al arrancar,
   cada media hora y al abrir Ajustes. Lo usan la sección Actualizar y los números que avisan afuera (`insignia()`). */
App.Actualizacion = (function () {
  'use strict';
  var estado = null, pidiendo = null, oyentes = [], apagado = false;
  function nuevos() { return !estado || estado.corriendo ? 0 : ((estado.nuevos || []).length || estado.pendientes || 0); }
  function poner(r) {
    estado = r;
    /* una actualización en curso (p. ej. se recargó la página a la mitad): la oficina se pone en obra */
    if (r && r.corriendo && r.actual && App.Obra && !App.Obra.activa()) App.Obra.vigilar(r.actual.commit);
    oyentes.slice().forEach(function (fn) { try { fn(nuevos()); } catch (e) { /* nada */ } }); }
  function activo() { return !apagado && !(App.nativo && App.nativo.hay); }
  function consultar() {
    if (pidiendo) return pidiendo;
    pidiendo = App.api.get('/api/actualizacion').then(function (r) { pidiendo = null; poner(r); return r; },
      function (e) { pidiendo = null; if (e.status === 404) { apagado = true; poner(null); } throw e; });
    return pidiendo;
  }
  function alCambiar(fn) { oyentes.push(fn); return function () { var i = oyentes.indexOf(fn); if (i >= 0) oyentes.splice(i, 1); }; }
  /* el número que avisa (riel, «Más»): se esconde solo si no hay nada */
  function insignia() {
    var el = App.h('span.insignia.aviso.oculto', { title: 'Hay una versión nueva' });
    function pintar(n) { el.textContent = n ? String(n) : ''; el.classList.toggle('oculto', !n); }
    alCambiar(pintar); pintar(nuevos());
    return el;
  }
  function revisar() { if (activo() && App.E && App.E.oficina) consultar().catch(function () {}); }
  setTimeout(revisar, 5000);
  setInterval(revisar, 30 * 60000);
  return { consultar: consultar, poner: poner, nuevos: nuevos, alCambiar: alCambiar, insignia: insignia, activo: activo };
})();
App.Ajustes = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var MAX_REGLAS = 40;
  var hojaAjustes = null;   // la hoja de Ajustes abierta, para cerrarla al arrancar una actualización

  /* App.api no tiene PUT (base.js no es de este módulo): mismo contrato de errores que App.api */
  function put(ruta, cuerpo) {
    return fetch(ruta, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }).then(function (r) {
      return r.text().then(function (t) {
        var d = null;
        try { d = t ? JSON.parse(t) : {}; } catch (e) { d = null; }
        if (!r.ok) { var e = new Error((d && d.error) || ('Error ' + r.status)); e.status = r.status; throw e; }
        return d || {};
      });
    });
  }

  /* Conectores nuevos de un agente. `porServ` = {servidor: {leer?: bool, actuar?: bool}} con lo que la persona tocó: eso se reemplaza
     por todas las herramientas de ese tipo; lo que no se tocó (y los servidores que ya no aparecen) queda como estaba. */
  function delTipo(s, tipo) { return (s.herramientas || []).filter(function (t) { return t.tipo === tipo; }).map(function (t) { return t.nombre; }); }
  function nuevosConectores(a, servidores, porServ) {
    porServ = porServ || {};
    var orig = a.conectores || [], salida = [];
    function serv(nom) { return (servidores || []).filter(function (x) { return x.nombre === nom; })[0]; }
    orig.forEach(function (c) {
      if (!serv(c.servidor) || !porServ[c.servidor]) salida.push({ servidor: c.servidor, leer: (c.leer || []).slice(), actuar: (c.actuar || []).slice() });
    });
    Object.keys(porServ).forEach(function (nom) {
      var s = serv(nom); if (!s) return;
      var o = orig.filter(function (c) { return c.servidor === nom; })[0] || { leer: [], actuar: [] };
      var t = porServ[nom], leer = (o.leer || []).slice(), actuar = (o.actuar || []).slice();
      if (t.leer !== undefined) leer = t.leer ? delTipo(s, 'leer') : [];
      if (t.actuar !== undefined) actuar = t.actuar ? delTipo(s, 'actuar') : [];
      if (t.leer !== undefined && t.actuar === undefined) actuar = actuar.filter(function (n) { return leer.indexOf(n) < 0; });
      if (t.actuar !== undefined && t.leer === undefined) leer = leer.filter(function (n) { return actuar.indexOf(n) < 0; });
      if (leer.length || actuar.length) salida.push({ servidor: nom, leer: leer, actuar: actuar });
    });
    return salida;
  }

  /* ---------------- el molde de todas las secciones ----------------
     Cada sección es una columna de bloques separados 24 (bloques()): cajas de filas «título + bajada | control»
     (grupo(), con App.ajuste), listas (App.caja con App.fila), conexiones (conexion()) y avisos (App.avisoCaja). La ayuda va
     debajo de la caja. Lo usan también whatsapp.js, instagram.js, secretos.js, secretaria.js, celular.js y push.js. */
  function bloques(hijos, clase) { return h('div.aj-bloques' + (clase ? '.' + clase : ''), hijos || null); }
  /* una caja de ajustes: `filas` (App.ajuste), la ayuda debajo y, si hay, un título de grupo arriba (op: {accion, cuenta}) */
  function grupo(titulo, filas, ayuda, op) {
    var cuerpo = [h('div.aj-filas', filas), ayuda ? h('div.ayuda', ayuda) : null];
    return titulo ? App.seccion(titulo, cuerpo, op) : h('div.aj-grupo', cuerpo);
  }
  /* lo mismo con una lista de filas (App.fila) en una caja */
  function lista(titulo, filas, ayuda, op) {
    var cuerpo = [App.caja(filas), ayuda ? h('div.ayuda', ayuda) : null];
    return titulo ? App.seccion(titulo, cuerpo, op) : h('div.aj-grupo', cuerpo);
  }
  /* El estado de una conexión, el mismo en todas (WhatsApp, Instagram, secretos, celular, avisos):
     'sin' → «Sin conectar» (neutra) · 'conectando' → «Conectando» (info, con giro) · 'conectado' → «Conectado» (ok) ·
     'error' → en rojo, con `texto` corto («Clave rechazada»); el motivo largo va en la bajada de la fila. */
  function estadoConexion(clave, texto) {
    if (clave === 'conectando') return App.estado('trabajando', { texto: texto || 'Conectando' });
    if (clave === 'conectado') return App.estado('listo', { texto: texto || 'Conectado' });
    if (clave === 'error') return App.estado('fallo', { texto: texto || 'Falló' });
    return App.estado(texto || 'Sin conectar');
  }
  /* Una conexión: una fila con su marca, el nombre, una bajada (el número, la cuenta o el motivo del error), la insignia de
     estado, UNA acción a la vista (Conectar, Probar…) y lo demás en «⋯» (Cambiar, Desconectar, Borrar).
     op: {icono, tono?, titulo, sub?, estado: clave de estadoConexion, textoEstado?, principal?: botón, mas?: ítems} */
  function conexion(op) {
    /* en el celular la bajada (el número, el motivo de un error) puede ir en dos renglones; con una acción a la vista, la
       insignia baja a la bajada (App.fila) */
    return App.fila({ marca: op.icono || 'enchufe', tono: op.tono, titulo: op.titulo, sub: op.sub || null, sub2: 'angosto', clase: 'aj-conexion',
      estado: op.insignia || estadoConexion(op.estado, op.textoEstado), principal: op.principal || null, mas: op.mas && op.mas.filter(Boolean).length ? op.mas : null });
  }
  /* un botón chico de la fila; `relleno` para el verbo que hace falta («Conectar») */
  function boton(texto, accion, relleno) { return h('button.btn.chico' + (relleno ? '.primario' : ''), { type: 'button', onclick: accion }, texto); }
  /* Elegir entre más de cinco: un desplegable de verdad (un botón con lo elegido que abre la lista entera con App.menu; en
     el celular, hoja de acciones), no un <select> del sistema. op: {opciones: [{valor, titulo}], valor, alCambiar(v),
     etiqueta}. Devuelve el botón con .poner(v) y .valor(). */
  function desplegable(op) {
    var valor = op.valor, txt = h('span.aj-desplegable-txt');
    var b = h('button.btn.chico.aj-desplegable', { type: 'button', 'aria-haspopup': 'menu', 'aria-label': op.etiqueta || '', onclick: function () {
      App.menu(b, op.opciones.map(function (o) {
        return { texto: o.titulo, icono: o.valor === valor ? 'ok' : null, accion: function () {
          if (o.valor === valor) return;
          valor = o.valor; pintar();
          if (op.alCambiar) op.alCambiar(valor);
        } };
      }));
    } }, txt, App.icono('abajo'));
    function pintar() { var o = op.opciones.filter(function (x) { return x.valor === valor; })[0]; txt.textContent = o ? o.titulo : String(valor || ''); }
    pintar();
    b.poner = function (v) { valor = v; pintar(); };
    b.valor = function () { return valor; };
    return b;
  }
  /* fuera de la ventana de Ajustes (una sección abierta en su propia hoja) el pie lleva «Listo»; adentro, nada */
  function pieListo(hj, extra) { if (!hj.enVentana) App.add(hj.pie, extra || null, App.boton.listo(hj)); }

  /* «claude_ai_Gmail» → «Gmail»: el nombre del servidor como se lo dirías a alguien. Los MCP agregados (`ofi_<id>`) tienen
     su propio nombre, que se recuerda cada vez que llega la lista de conectores (recordarTitulos). */
  var titulos = {};
  function recordarTitulos(servidores) { (servidores || []).forEach(function (x) { if (x && x.titulo) titulos[x.nombre] = x.titulo; }); }
  function nombreServidor(n) {
    if (titulos[n]) return titulos[n];
    var t = String(n || '').replace(/^claude[_ .-]?ai[_ .-]+/i, '').replace(/^plugin_[^_]+_/, '').replace(/[_-]+/g, ' ').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : String(n || '');
  }

  /* ---------------- reglas ---------------- */
  /* `crear` (opcional) reemplaza a App.hoja: la ventana de Ajustes lo usa para dibujar la sección adentro */
  /* Se guarda solo, como el resto de Ajustes: cada regla al terminar de escribirla (al salir del campo) y al borrarla,
     con «Deshacer». Una regla nueva vacía no se guarda hasta que tenga texto. */
  function reglas(crear) {
    /* al salir de la sección (u otra sección, o cerrar Ajustes) con una regla a medio escribir, se guarda igual */
    var hj = (crear || App.hoja)({ titulo: 'Reglas de la oficina', ancho: 580, alCerrar: function () { if (filas.length) guardar('Regla guardada.'); } });
    var zona = bloques(), err = h('div.error-txt');
    var filas = [];     // [{id, origen, txt, el}]
    var guardadas = [];   // lo último guardado (para «Deshacer»)
    var cola = Promise.resolve();
    var nueva = h('button.btn', { type: 'button', onclick: function () { agregar({ texto: '' }, true); } }, App.icono('mas'), 'Nueva regla');
    App.add(hj.cuerpo, zona, err);
    pieListo(hj);
    App.add(zona, App.cargando('Trayendo las reglas…'));

    function textoDe(rs) { return JSON.stringify(rs.map(function (r) { return r.texto; })); }
    function actuales() {
      return filas.map(function (f) {
        var o = { texto: f.txt.value.trim() };
        if (f.id) o.id = f.id;
        if (f.origen) o.origen = f.origen;
        return o;
      }).filter(function (o) { return o.texto; });
    }
    /* guarda la lista entera (PUT /api/reglas) si cambió; `texto` es la tostada */
    function guardar(texto, campo) {
      var rs = actuales();
      if (textoDe(rs) === textoDe(guardadas)) return;
      var antes = guardadas;
      err.textContent = '';
      cola = cola.then(function () {
        return App.guardando(function () {
          return put('/api/reglas', { reglas: rs }).then(function (r) {
            guardadas = r.reglas || rs;
            App.guardado(texto, function () {
              App.guardando(function () { return put('/api/reglas', { reglas: antes }).then(function (r2) { guardadas = r2.reglas || antes; pintar(guardadas); }); });
            });
          });
        }, { campo: campo && campo.isConnected ? campo : null });
      });
    }
    function crecer(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }   // el alto depende del texto
    function fila(r) {
      var item = { id: r.id, origen: r.origen };
      item.txt = h('textarea.campo.aj-regla-txt', { rows: 1, maxlength: 600, placeholder: 'Una regla corta y concreta, en segunda persona.', 'aria-label': 'Regla' });
      item.txt.value = r.texto || '';
      item.txt.addEventListener('input', function () { crecer(item.txt); });
      item.txt.addEventListener('change', function () { guardar('Regla guardada.', item.txt); });
      var mas = App.botonMas([{ texto: 'Borrar la regla', icono: 'papelera', peligro: true, accion: function () {
        filas.splice(filas.indexOf(item), 1); item.el.remove();
        if (!filas.length) pintar([]);
        guardar('Regla borrada.');
      } }]);
      item.el = h('div.aj-regla', h('div.aj-regla-cuerpo', item.txt, r.origen ? h('div.fila-sub.aj-regla-cita', r.origen) : null), mas);
      return item;
    }
    function agregar(r, foco) {
      if (filas.length >= MAX_REGLAS) return;
      var caja = zona.querySelector('.caja');
      if (!caja) { pintar([]); caja = zona.querySelector('.caja') || null; }
      var item = fila(r);
      filas.push(item);
      if (caja) { var v = caja.querySelector('.aj-regla-vacia'); if (v) v.remove(); caja.appendChild(item.el); }
      nueva.disabled = filas.length >= MAX_REGLAS;
      requestAnimationFrame(function () { crecer(item.txt); });
      if (foco) item.txt.focus();
    }
    function pintar(rs) {
      filas = rs.map(fila);
      var cuerpo = filas.length ? filas.map(function (f) { return f.el; })
        : [h('div.aj-regla-vacia', App.vacio('regla', 'Todavía no hay reglas', 'Por ejemplo: «No inventes datos: si falta algo, preguntalo».'))];
      App.add(App.vaciar(zona),
        lista(null, cuerpo, 'Valen para todos los agentes: se suman a sus instrucciones. Se guardan solas al terminar de escribir cada una.'),
        h('div', nueva));
      nueva.disabled = filas.length >= MAX_REGLAS;
      requestAnimationFrame(function () { filas.forEach(function (f) { crecer(f.txt); }); });
    }

    api().get('/api/reglas').then(function (r) {
      guardadas = r.reglas || [];
      pintar(guardadas);
    }).catch(function (e) { App.vaciar(zona).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* ---------------- conectores ----------------
     Agrupados por origen. «De la oficina»: los que trae la app (WhatsApp, Instagram, cada uno en su pantalla de adentro,
     SUB) y los MCP que agregó la persona (conectores-mcp.ts: URL y clave, con su pantalla encima); andan con cualquier
     motor. «De tu cuenta de Claude»: los que detectó claude en claude.ai (solo con Claude Code), cada uno con su detalle
     plegado. Abajo, para los que tienen leer y actuar (los de Claude y los MCP agregados), la decisión de acceso (todos
     usan todos / elegir por agente) y, si se elige por agente, qué usa cada uno. Todo se guarda al tocarlo (con «Deshacer»). */
  function conectores(crear) {
    var vivo = true, reloj = null;
    /* «Actualizar» va en el título de la lista de conectores de Claude: el mismo lugar en la compu y en el celular */
    var actualizar = h('button.btn.chico', { type: 'button', onclick: refrescar }, App.icono('recargar'), 'Actualizar');
    var hj = crear({ titulo: 'Conectores', ancho: 760, alCerrar: function () { vivo = false; clearTimeout(reloj); } });
    var zonaPropios = bloques(), cont = bloques(), err = h('div.error-txt');
    var datos = null;
    var cola = Promise.resolve();   // los guardados de a uno: cada uno parte de lo que quedó guardado
    App.add(hj.cuerpo, bloques([zonaPropios, cont]), err);
    pieListo(hj);
    App.add(cont, App.cargando('Trayendo los conectores…'));

    /* ---- de la oficina: una fila por conector propio, con su estado; al tocarla se entra a su pantalla ---- */
    var PROPIOS = [
      { id: 'whatsapp', ruta: '/api/whatsapp', icono: 'charla', estado: estadoWhatsApp },
      { id: 'instagram', ruta: '/api/instagram', icono: 'camara', estado: estadoInstagram }
    ];
    function estadoWhatsApp(r) {
      var e = r && r.estado;
      if (e === 'conectado') return { clave: 'conectado', sub: r.numero || 'Lee los chats que elegiste' };
      if (e === 'esperando_qr' || e === 'conectando') return { clave: 'conectando', sub: r.numero || 'Abriendo la sesión…' };
      if (e === 'revocado') return { clave: 'error', texto: 'Sesión cerrada', sub: 'WhatsApp cerró la sesión de la oficina' };
      if (e === 'caido') return { clave: 'error', texto: 'Desconectado', sub: 'Dejó de intentar conectarse' };
      return { clave: 'sin', sub: 'Lee los chats que elijas, sin mandar mensajes' };
    }
    function estadoInstagram(r) {
      if (!r || !r.configurada) return { clave: 'sin', sub: 'Lee cuentas públicas, por Apify' };
      if (!r.legible) return { clave: 'error', texto: 'No se puede leer', sub: 'La clave guardada no se puede leer en esta compu' };
      if (r.estado === 'invalido') return { clave: 'error', texto: 'Clave rechazada', sub: 'Apify rechazó la clave' };
      if (r.estado === 'valido') return { clave: 'conectado', sub: 'Cuentas públicas, por Apify' };
      return { clave: 'sin', texto: 'Sin probar', sub: 'Clave guardada, falta probarla' };
    }
    var estadosPropios = {};   // id → {clave, texto?, sub}: se piden una vez al abrir
    function cargarPropios() {
      PROPIOS.forEach(function (p) {
        if (!subVisible(p.id)) return;
        api().get(p.ruta).then(function (r) { if (vivo) { estadosPropios[p.id] = p.estado(r); pintarPropios(); } })
          .catch(function () { if (vivo) { estadosPropios[p.id] = { clave: 'sin', sub: 'No se pudo ver el estado' }; pintarPropios(); } });
      });
    }
    /* un MCP agregado: su estado según la última prueba */
    function estadoMCP(s) {
      if (s.disponible) return { clave: 'conectado', sub: resumen(s) };
      if (s.estado === 'failed') return { clave: 'error', texto: 'No anda', sub: 'Tocá para ver qué pasó' };
      if (s.estado === 'needs-auth') return { clave: 'sin', texto: 'Falta iniciar sesión', sub: 'Tocá para iniciarla' };
      return { clave: 'sin', texto: 'Sin probar', sub: 'Tocá para probarlo' };
    }
    function pintarPropios() {
      var filas = PROPIOS.filter(function (p) { return subVisible(p.id); }).map(function (p) {
        var e = estadosPropios[p.id];
        return App.fila({ marca: h('span.aj-ico', { style: { background: COLORES[p.id] || '#8e8e93' } }, App.icono(p.icono)), titulo: SUB[p.id].texto,
          sub: e ? e.sub : 'Mirando…', estado: e ? estadoConexion(e.clave, e.texto) : null, flecha: true, alTocar: function () { hj.entrar(p.id); } });
      });
      agregados().forEach(function (s) {
        var e = estadoMCP(s);
        filas.push(App.fila({ marca: h('span.aj-ico', { style: { background: '#6e6a63' } }, App.icono('enchufe')), titulo: s.titulo || nombreServidor(s.nombre),
          sub: e.sub, estado: estadoConexion(e.clave, e.texto), flecha: true, alTocar: function () { abrirMCP(s.nombre.replace(/^ofi_/, '')); } }));
      });
      filas.push(App.fila({ marca: 'mas', titulo: 'Agregar un conector MCP', sub: 'Un servidor MCP remoto: su dirección y una clave o iniciar sesión', flecha: true, alTocar: function () { formularioMCP(); } }));
      App.vaciar(zonaPropios).appendChild(App.seccion('De la oficina', [App.caja(filas),
        h('div.ayuda', 'Andan con cualquier motor. WhatsApp e Instagram se asignan en la ficha de cada agente; los MCP agregados, también en la tabla de abajo.')]));
    }
    function agregados() { return ((datos && datos.servidores) || []).filter(function (s) { return s.origen === 'mcp'; }); }

    /* ---- MCP agregados: agregar uno (POST /api/conectores/mcp) y su pantalla (probar, cambiar la clave, sacarlo) ---- */
    function formularioMCP() {
      var hp = App.empujar(hj, { titulo: 'Agregar un conector MCP', ancho: 560 });
      var nombre = h('input.campo', { maxlength: 40, placeholder: 'Notion, Linear, mi servidor…', autocomplete: 'off' });
      var url = h('input.campo', { type: 'url', placeholder: 'https://…/mcp', spellcheck: 'false', autocomplete: 'off' });
      var clave = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: 'Si el servidor pide una' });
      var encab = h('input.campo', { placeholder: 'Authorization', spellcheck: 'false', autocomplete: 'off', maxlength: 40 });
      var e2 = h('div.error-txt');
      var agregar = h('button.btn.primario', { onclick: function () {
        if (!nombre.value.trim()) { nombre.focus(); return; }
        if (!url.value.trim()) { url.focus(); return; }
        var c = { nombre: nombre.value, url: url.value };
        if (clave.value.trim()) c.clave = clave.value;
        if (encab.value.trim()) c.encabezado = encab.value.trim();
        e2.textContent = ''; agregar.disabled = true; agregar.textContent = 'Probando…';
        api().post('/api/conectores/mcp', c).then(function (r) {
          clave.value = '';
          if (vivo) cargar();
          /* pide iniciar sesión: el paso sigue en esta misma hoja (cerrarla y abrir otra a la vez desordena el historial) */
          if (r.sesion && r.servidor) { sesionMCP(r.servidor, function () { if (vivo) cargar(); }, hp); return; }
          hp.cerrar();
          App.guardado(r.mensaje || 'Agregado.');
        }).catch(function (e) { e2.textContent = e.message; agregar.disabled = false; agregar.textContent = 'Agregar'; });
      } }, 'Agregar');
      App.add(hp.cuerpo, bloques([
        App.grupoForm([['Nombre', nombre], ['Dirección', url], ['Clave o token', clave, { opcional: true }]],
          'La pruebo al agregarlo y queda guardada en tu compu, cifrada. Ningún agente la ve. Si el servidor pide iniciar sesión, dejala vacía: te llevo a iniciarla.'),
        h('details.aj-detalle', h('summary', 'La clave va en otro encabezado'),
          App.grupoForm([['Encabezado', encab]], 'Por defecto va en Authorization, como «Bearer <clave>». Si el servicio pide otro (por ejemplo X-Api-Key), escribilo acá y la clave va sola.')),
        e2]));
      App.add(hp.pie, App.acciones([], [App.boton.cancelar(hp, 'Cancelar', function () { clave.value = ''; hp.cerrar(); }), App.boton.principal(agregar, { abajo: true })]));
      setTimeout(function () { nombre.focus(); }, 0);
    }
    /* Iniciar sesión en un MCP agregado (POST/GET /api/conectores/mcp/:id/sesion): se abre la página del servicio en el navegador,
       la persona aprueba y el navegador vuelve a la oficina; acá se espera mirando cómo va. */
    function sesionMCP(sv, alListo, dentro) {
      /* `dentro`: una hoja que ya está abierta (la del formulario de agregar) */
      var hs = dentro || App.hoja({ titulo: 'Iniciar sesión en ' + sv.nombre, ancho: 500, modal: true });
      if (dentro && dentro.titulo) dentro.titulo('Iniciar sesión en ' + sv.nombre);
      var pestana = null, sondeo = null, muerta = false, url = '';
      function parar() { if (sondeo) { clearTimeout(sondeo); sondeo = null; } }
      function cerrar() { muerta = true; parar(); hs.cerrar(); }
      function vista(nodos, botones) {
        App.vaciar(hs.cuerpo); nodos.forEach(function (n) { if (n) hs.cuerpo.appendChild(n); });
        App.vaciar(hs.pie); hs.pie.appendChild(App.acciones([], botones));
      }
      function cancelar() { return h('button.btn.hoja-cancelar', { type: 'button', onclick: cerrar }, dentro ? 'Ahora no' : 'Cancelar'); }
      /* a dónde vuelve el navegador: la dirección de la oficina tal como la ve (en la app de escritorio local, la arma el servidor) */
      function base() {
        if (/^https?:$/.test(location.protocol)) return location.origin;
        return (window.oficinaApp && window.oficinaApp.url) || undefined;
      }
      function inicio(error) {
        var b = h('button.btn.primario.hoja-principal', { type: 'button', onclick: empezar }, 'Iniciar sesión');
        vista([h('p', (dentro ? 'Lo agregué. ' : '') + sv.nombre + ' se conecta con tu cuenta del servicio, sin clave. Se abre su página en el navegador: iniciás sesión, aprobás el acceso y volvés acá.'),
          dentro ? h('div.ayuda', 'Si lo dejás para después, queda en la lista como «Falta iniciar sesión».') : null,
          h('div.ayuda', 'La sesión queda cifrada en tu compu y se renueva sola. Ningún agente la ve.'),
          error ? App.avisoCaja('error', error) : null], [cancelar(), b]);
      }
      function empezar() {
        /* la pestaña se abre dentro del clic (después de esperar, el navegador la bloquea); en la app de escritorio se abre el navegador del sistema */
        if (/^https?:$/.test(location.protocol)) { try { pestana = window.open('', '_blank'); } catch (e) { pestana = null; } }
        vista([h('p.aj-esperando', h('span.giro'), 'Preparando…')], [cancelar()]);
        var cuerpo = {}; var b = base(); if (b) cuerpo.base = b;
        api().post('/api/conectores/mcp/' + sv.id + '/sesion', cuerpo).then(function (r) {
          if (muerta) { try { if (pestana) pestana.close(); } catch (e) {} return; }
          url = r.url;
          if (pestana) { try { pestana.location.href = url; } catch (e) { pestana = null; } }
          if (!pestana) window.open(url, '_blank', 'noopener');
          esperando();
        }).catch(function (e) { try { if (pestana) pestana.close(); } catch (e2) {} pestana = null; inicio(e.message); });
      }
      function esperando() {
        vista([h('p.aj-esperando', h('span.giro'), 'Esperando que inicies sesión en el navegador…'),
          h('div.ayuda', '¿No se abrió? ', h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Abrila acá'), '.')], [cancelar()]);
        mirar();
      }
      function mirar() {
        parar();
        sondeo = setTimeout(function () {
          api().get('/api/conectores/mcp/' + sv.id + '/sesion').then(function (r) {
            if (muerta) return;
            if (r.fase === 'ok') { cerrar(); App.guardado(r.mensaje || 'Sesión iniciada.'); if (alListo) alListo(); return; }
            if (r.fase === 'error') { inicio(r.mensaje || 'No se pudo iniciar sesión.'); return; }
            mirar();
          }).catch(function () { if (!muerta) mirar(); });
        }, 1200);
      }
      inicio();
    }
    function abrirMCP(id) {
      var hp = App.empujar(hj, { titulo: 'Conector MCP', ancho: 600 });
      var zona = bloques(), e2 = h('div.error-txt'), sv = null, mensaje = '';
      App.add(hp.cuerpo, zona, e2);
      App.add(hp.pie, App.acciones([], [App.boton.listo(hp)]));
      App.add(zona, App.cargando('Trayendo el conector…'));
      function traer() {
        api().get('/api/conectores/mcp').then(function (r) {
          sv = (r.servidores || []).filter(function (x) { return x.id === id; })[0];
          if (!sv) { App.vaciar(zona).appendChild(App.avisoCaja('aviso', 'Ese conector ya no está.')); return; }
          dibujar();
        }).catch(function (e) { e2.textContent = e.message; });
      }
      function poner(r) { if (r.servidor) sv = r.servidor; mensaje = r.mensaje || ''; dibujar(); if (vivo) cargar(); }
      function probar(b) {
        if (b) b.disabled = true;
        api().post('/api/conectores/mcp/' + id + '/probar').then(function (r) { poner(r); if (sv.estado === 'ok') App.guardado(r.mensaje || 'Anda.'); })
          .catch(function (e) { e2.textContent = e.message; if (b) b.disabled = false; });
      }
      function cambiarClave() {
        var campo = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: 'La clave nueva', 'aria-label': 'Clave nueva' });
        var ok = h('button.btn.primario', { type: 'submit' }, 'Guardar');
        var form = h('form.aj-form-clave', { onsubmit: function (ev) {
          ev.preventDefault();
          if (!campo.value.trim()) { campo.focus(); return; }
          ok.disabled = true; ok.textContent = 'Probando…';
          api().patch('/api/conectores/mcp/' + id, { clave: campo.value }).then(function (r) { campo.value = ''; poner(r); App.guardado('Clave cambiada.'); })
            .catch(function (e) { e2.textContent = e.message; ok.disabled = false; ok.textContent = 'Guardar'; });
        } }, campo, h('button.btn', { type: 'button', onclick: function () { dibujar(); } }, 'Cancelar'), ok);
        App.vaciar(zona).appendChild(App.seccion('Cambiar la clave de ' + sv.nombre, h('div.aj-grupo', form)));
        setTimeout(function () { campo.focus(); }, 0);
      }
      function iniciar() { sesionMCP(sv, function () { traer(); if (vivo) cargar(); }); }
      function cerrarSesion() {
        App.confirmar('¿Cerrar la sesión de «' + sv.nombre + '»?', 'Los agentes dejan de poder usarlo hasta que la vuelvas a iniciar. El conector y sus asignaciones quedan.', 'Cerrar sesión', true).then(function (si) {
          if (!si) return;
          api().del('/api/conectores/mcp/' + id + '/sesion').then(function (r) { poner(r); App.guardado('Sesión cerrada.'); }).catch(App.fallo);
        });
      }
      function quitar() {
        var n = (sv.agentes || []).length;
        App.confirmar('¿Sacar «' + sv.nombre + '»?', (n ? (n === 1 ? 'Un agente lo usa: deja de tenerlo. ' : n + ' agentes lo usan: dejan de tenerlo. ') : '') + (sv.auth === 'oauth' ? 'La sesión se borra de tu compu.' : 'La clave se borra de tu compu.'), 'Sacar', true).then(function (si) {
          if (!si) return;
          api().del('/api/conectores/mcp/' + id).then(function () {
            App.guardado('Se sacó «' + sv.nombre + '».');
            hp.cerrar(); if (vivo) cargar();
            api().get('/api/estado').then(function (r) { if (r && r.oficina) App.actualizar(r.oficina); }).catch(function () {});
          }).catch(App.fallo);
        });
      }
      function dibujar() {
        e2.textContent = '';
        hp.titulo && hp.titulo(sv.nombre);
        var oauth = sv.auth === 'oauth', falta = oauth && sv.sesion !== 'iniciada';
        var est = sv.estado === 'ok' ? 'conectado' : sv.estado === 'error' ? 'error' : 'sin';
        var sub = sv.url.replace(/^https?:\/\//, '');
        var principal = falta ? boton('Iniciar sesión', iniciar, true) : boton('Probar', function (ev) { probar(ev.currentTarget); }, sv.estado !== 'ok');
        var mas = oauth
          ? (falta ? [] : [{ texto: 'Iniciar sesión de nuevo', icono: 'llave', accion: iniciar }, { texto: 'Cerrar sesión', icono: 'candado', accion: cerrarSesion }, '-'])
          : [{ texto: sv.conClave ? 'Cambiar la clave' : 'Ponerle una clave', icono: 'llave', accion: cambiarClave }, '-'];
        mas.push({ texto: 'Sacar el conector', icono: 'papelera', peligro: true, accion: quitar });
        var fila = conexion({ icono: 'enchufe', titulo: sv.nombre, sub: sub, estado: est,
          textoEstado: est === 'error' ? 'No anda' : sv.estado === 'sin_sesion' ? 'Falta iniciar sesión' : est === 'sin' ? 'Sin probar' : null,
          principal: principal, mas: mas });
        var ayuda = oauth
          ? (falta ? 'Este servidor se conecta iniciando sesión con tu cuenta, sin clave. ' : 'Sesión iniciada; se renueva sola y queda cifrada en tu compu. ')
          : (sv.conClave ? (sv.cifrada ? 'Clave guardada y cifrada en tu compu. ' : 'Clave guardada en tu compu. ') : 'Sin clave. ');
        var aviso = sv.estado === 'error' && sv.error ? App.avisoCaja('error', sv.error)
          : sv.estado === 'sin_sesion' && sv.error && sv.error !== 'Falta iniciar sesión.' ? App.avisoCaja('aviso', sv.error)
          : mensaje && sv.estado === 'ok' ? App.avisoCaja('info', mensaje, { icono: 'ok' }) : null;
        var tools = sv.herramientas || [];
        var nAg = (sv.agentes || []).length;
        App.add(App.vaciar(zona),
          h('div.aj-grupo', App.caja(fila),
            aviso, h('div.ayuda', ayuda + 'Anda con Claude Code y con OpenCode.')),
          tools.length ? App.seccion('Herramientas', [h('div.cx-herr.aj-mcp-herr', tools.map(function (t) {
            return h('span', { title: t.descripcion || '' }, insigniaTipo(t.tipo), t.nombre);
          })), h('div.ayuda', 'Leer son las que solo consultan. Actuar son las que hacen algo afuera, y siempre piden tu aprobación.')], { cuenta: String(tools.length) }) : null,
          App.seccion('Quién lo usa', [nAg ? App.caja(sv.agentes.map(function (a) {
            var ag = App.agente ? App.agente(a.id) : null;
            return App.fila({ marca: ag || 'personas', titulo: a.nombre, alTocar: App.Agente && App.Agente.abrir ? function () { App.Agente.abrir(a.id); } : null });
          })) : null, h('div.ayuda', (nAg ? '' : 'Todavía ningún agente lo usa. ') + 'Se asigna en la ficha de cada agente (Permisos) o en la tabla de Conectores.')]));
      }
      traer();
    }

    function cargar() {
      api().get('/api/conectores').then(function (r) {
        if (!vivo) return;
        datos = r;
        recordarTitulos(r.servidores);
        pintar();
        // mientras detecta, se vuelve a preguntar cada 2 s
        clearTimeout(reloj);
        if (r.detectando) reloj = setTimeout(function () { if (vivo) cargar(); }, 2000);
      }).catch(function (e) { if (vivo) App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
    }
    function refrescar() {
      actualizar.disabled = true; err.textContent = '';
      // el POST espera a que termine la detección: mientras tanto se muestra «detectando»
      if (datos) { datos.detectando = true; pintar(); }
      api().post('/api/conectores/actualizar').then(function (r) {
        if (!vivo) return;
        if (r.error) err.textContent = r.error;
        datos = r; recordarTitulos(r.servidores); pintar();
      }).catch(function (e) { if (vivo) { err.textContent = e.message; if (datos) { datos.detectando = false; pintar(); } } })
        .then(function () { actualizar.disabled = false; });
    }

    function insigniaTipo(t) { return h('span.insignia.' + (t === 'leer' ? 'leer' : 'actuar'), t === 'leer' ? 'leer' : 'actuar'); }

    /* «3 para leer · 2 para actuar» */
    function resumen(s) {
      var l = delTipo(s, 'leer').length, a = delTipo(s, 'actuar').length;
      return [l ? l + ' para leer' : null, a ? a + ' para actuar' : null].filter(Boolean).join(' · ') || 'Sin herramientas';
    }
    /* un conector: la fila (nombre, cuántas herramientas, estado si no anda) que se abre para ver sus herramientas */
    function filaServidor(s) {
      var tools = s.herramientas || [];
      return h('details.aj-cx',
        h('summary.fila', h('span.fila-marca.ico', App.icono('enchufe')),
          h('div.fila-txt', h('div.fila-tit', nombreServidor(s.nombre)), h('div.fila-sub', s.disponible ? resumen(s) : 'Conectalo en claude.ai')),
          h('div.fila-der', s.disponible ? null : estadoConexion('error', s.estado === 'needs-auth' ? 'Falta autorizar' : 'No disponible'),
            tools.length ? h('span.fila-flecha', App.icono('abajo')) : null)),
        tools.length ? h('div.cx-herr.aj-cx-herr', tools.map(function (t) { return h('span', insigniaTipo(t.tipo), t.corto); })) : null);
    }

    var SOLO_CLAUDE = 'Solo con Claude Code: son de tu cuenta de claude.ai.';
    function pintar() {
      App.vaciar(cont);
      pintarPropios();
      var todosServs = (datos && datos.servidores) || [];
      var servs = todosServs.filter(function (s) { return s.origen !== 'mcp'; });
      var cuando = datos.detectando ? 'Mirando qué conectores tenés en claude.ai… puede tardar un minuto. Mientras tanto ves lo último que se detectó.'
        : datos.detectado ? 'Detectado ' + App.hace(datos.detectado) + '.' : '';
      // la tabla y «todos usan todos» valen para los de Claude y los MCP agregados (los que tienen leer y actuar)
      var disp = todosServs.filter(function (s) { return s.disponible; });
      var agentes = (App.E.oficina && App.E.oficina.agentes) || [];
      var nota = App.notaSoloClaude('Lo que elijas acá vale cuando vuelvas a Claude Code.');
      if (!servs.length) {
        cont.appendChild(App.seccion('De tu cuenta de Claude', [nota,
          datos.detectando ? App.avisoCaja('info', cuando, { giro: true })
            : App.caja(App.fila({ marca: 'enchufe', titulo: 'No se detectó ningún conector', sub: 'Conectalos en claude.ai y tocá «Actualizar»' }))],
          { accion: actualizar, ayuda: SOLO_CLAUDE }));
      } else {
        cont.appendChild(App.seccion('De tu cuenta de Claude', [nota,
          datos.detectando ? App.avisoCaja('info', cuando, { giro: true }) : null,
          h('div.caja', servs.map(filaServidor)),
          h('div.ayuda', (datos.detectado && !datos.detectando ? cuando + ' ' : '') + 'Leer son las herramientas que solo consultan. Actuar son las que hacen algo afuera, y siempre piden tu aprobación.')],
          { accion: actualizar, ayuda: SOLO_CLAUDE }));
      }
      if (disp.length && agentes.length) cont.appendChild(eleccionAcceso());
      if (!disp.length || !agentes.length || modoAcceso() === 'todos') return;
      var cab1 = h('tr', h('th', 'Agente'), disp.map(function (s) { return h('th', { colspan: 2 }, s.titulo || nombreServidor(s.nombre)); }));
      var cab2 = h('tr.cx-sub', h('th'), disp.map(function () { return [h('th', 'Leer'), h('th', 'Actuar')]; }));
      var filas = agentes.map(function (a) {
        return h('tr', h('td', h('span.cx-agente', App.persona(a, { cara: 'retrato', tam: 64 }))),
          disp.map(function (s) { return [celda(a, s, 'leer'), celda(a, s, 'actuar')]; }));
      });
      cont.appendChild(App.seccion('Qué conectores usa cada agente', h('div.cx-tabla-caja', h('table.cx-tabla', h('thead', cab1, cab2), h('tbody', filas)))));
    }

    /* `conectores_agentes` (toda la app, PUT /api/preferencias): «todos» = cada agente usa todos los conectores
       conectados (leer libre; actuar siempre como propuesta que aprobás); «por_agente» = la tabla de abajo. */
    function modoAcceso() { return (App.E.estado && App.E.estado.conectores_agentes) || 'por_agente'; }
    var ACCESOS = [
      { valor: 'todos', titulo: 'Todos los agentes usan todos · más simple',
        sub: 'Cada agente puede leer con cualquier conector conectado. Mandar, publicar o crear algo afuera sigue siendo una propuesta que aprobás vos.' },
      { valor: 'por_agente', titulo: 'Elegir por agente',
        sub: 'Marcás en una tabla qué conectores usa cada agente, para leer y para actuar.' },
    ];
    function eleccionAcceso() {
      var el = App.elegir({ forma: 'lista', etiqueta: 'Quién usa los conectores', opciones: ACCESOS, valor: modoAcceso(), alCambiar: elegirAcceso });
      return App.seccion('Quién usa los conectores', [el, h('div.ayuda', 'Los de tu cuenta de Claude y los MCP agregados. WhatsApp e Instagram se eligen siempre en la ficha de cada agente.')]);
    }
    function elegirAcceso(id) {
      var antes = modoAcceso();
      if (id === antes) return;
      err.textContent = '';
      function poner(v, silencioso) {
        return App.guardando(function () {
          return api().put('/api/preferencias', { conectores_agentes: v }).then(function (r) {
            if (App.E && App.E.estado) App.E.estado.conectores_agentes = r.conectores_agentes;
            if (!vivo) return;
            if (!silencioso) App.guardado(v === 'todos' ? 'Todos los agentes usan todos los conectores.' : 'Elegís qué conectores usa cada agente.', function () { poner(antes, true); });
            pintar();
          });
        }, { alFallar: function () { if (vivo) pintar(); } });
      }
      poner(id);
    }

    function asignado(a, s) {
      var ag = App.agente(a.id) || a;
      return ((ag.conectores || []).filter(function (c) { return c.servidor === s.nombre; })[0]) || { leer: [], actuar: [] };
    }
    function celda(a, s, tipo) {
      var todas = delTipo(s, tipo);
      var td = h('td');
      if (!todas.length) { td.appendChild(h('span.tenue', '–')); return td; }
      var asig = asignado(a, s), lista = (asig[tipo] || []);
      var tiene = todas.filter(function (n) { return lista.indexOf(n) >= 0; }).length;
      var ck = h('input', { type: 'checkbox', title: (tipo === 'leer' ? 'Puede leer con ' : 'Puede actuar con ') + nombreServidor(s.nombre) });
      ck.checked = tiene === todas.length; ck.indeterminate = tiene > 0 && tiene < todas.length;
      ck.addEventListener('change', function () { ck.indeterminate = false; guardarCelda(a.id, s.nombre, tipo, ck); });
      td.appendChild(ck);
      return td;
    }

    /* se guarda al marcar: un PATCH por cambio, en fila, sobre lo último guardado */
    function guardarCelda(id, serv, tipo, ck) {
      var valor = ck.checked, previo = null, nombre = '';
      cola = cola.then(function () {
        return App.guardando(function () {
          var ag = App.agente(id); if (!ag) return null;
          nombre = ag.nombre;
          previo = JSON.parse(JSON.stringify(ag.conectores || []));
          var t = {}; t[tipo] = valor;
          var porServ = {}; porServ[serv] = t;
          return api().patch('/api/agentes/' + encodeURIComponent(id), { conectores: nuevosConectores(ag, datos.servidores, porServ) }).then(function (r) {
            App.actualizar(r.oficina);
            ck.checked = valor;
            App.guardado(nombre + ': ' + nombreServidor(serv) + ' guardado.', function () {
              App.guardando(function () { return api().patch('/api/agentes/' + encodeURIComponent(id), { conectores: previo }).then(function (r2) { App.actualizar(r2.oficina); if (vivo) pintar(); }); });
            });
          });
        }, { alFallar: function () { ck.checked = !valor; } });
      });
    }

    pintarPropios();
    cargarPropios();
    cargar();
  }

  /* ---------------- ventana de Ajustes ----------------
     Una sola hoja con las secciones a la izquierda (en el celular, la lista primero y al tocar se entra). Cada sección es
     la misma función que antes abría su propia hoja: recibe `crear` en lugar de App.hoja y dibuja adentro. Ahí, `cerrar`
     vuelve a dibujar la sección (después de guardar se ve lo guardado) y `enVentana` le avisa que no ponga «Cancelar». */
  var atajo = /Mac/.test(navigator.platform || navigator.userAgent) ? '⌘,' : 'Ctrl+,';

  function modoPermisos() {
    var m = App.E.estado && App.E.estado.modo_permisos;
    if (m === 'auto' && App.esOpenCode && App.esOpenCode()) return 'Preguntarme siempre';   // el automático es de Claude Code
    return m === 'auto' ? 'Automático' : m === 'preguntar' ? 'Preguntarme siempre' : '';
  }
  /* Las secciones de adentro: no van en la lista, se entra desde la sección que las agrupa (`hijos`). Se pueden abrir
     directo con App.Ajustes.abrir(id) (la paleta, «Cuánto te preguntan»…): se abre la que las agrupa y se entra. */
  var SUB = {
    reglas: { texto: 'Reglas', icono: 'regla', pintar: function (c) { reglas(c); } },
    decisiones: { texto: 'Decisiones', icono: 'escudo', visible: function () { return !!App.Decisiones; }, pintar: function (c) { App.Decisiones.pintar(c); } },
    /* lo que ejecutaron (hechos.js): la nota dice cuántas cosas hicieron hoy y cuántas fallaron */
    hechos: { texto: 'Lo que hicieron', icono: 'ok', visible: function () { return !!App.Hechos; }, pintar: function (c) { App.Hechos.pintar(c); },
      nota: function () { return App.Hechos.nota(); } },
    trabajo: { texto: 'Carpetas de trabajo', icono: 'carpeta', pintar: carpetasTrabajo,
      nota: function () { var n = ((App.E.oficina && App.E.oficina.carpetasTrabajo) || []).length; return n ? String(n) : ''; } },
    motor: { texto: 'Motor de agentes', icono: 'capas', pintar: motorAjustes, nota: nombreMotor },
    ia: { texto: 'Modelos y consumo', icono: 'medidor', pintar: iaAjustes },
    /* la elige la persona la primera vez que abre la app (permisos.js); acá se ve y se cambia */
    permisos: { texto: 'Permisos', icono: 'escudo', nota: modoPermisos,
      visible: function () { return !!(App.Permisos && (App.Permisos.pintarModo || App.Permisos.abrirModo)); }, pintar: permisos },
    /* conectores de la oficina (una sola conexión para toda la app: WhatsApp por QR, Instagram por Apify); se entra desde
       Conectores, que dibuja sus filas con el estado (no usa `hijos`: Conectores tiene su propia pantalla) */
    whatsapp: { texto: 'WhatsApp', icono: 'charla', visible: function () { return !!App.WhatsApp; }, pintar: function (c) { App.WhatsApp.pintar(c); } },
    instagram: { texto: 'Instagram', icono: 'camara', visible: function () { return !!App.Instagram; }, pintar: function (c) { App.Instagram.pintar(c); } }
  };
  Object.keys(SUB).forEach(function (k) { SUB[k].id = k; });
  /* Actualizar no es una pantalla de adentro: se ve directo en Sistema. Solo en la versión web (en el navegador): la app
     de escritorio se actualiza sola desde las releases. El número de cambios nuevos sube a la fila Sistema. */
  function hayActualizar() { return !App.nativo.hay; }
  function notaActualizar() { var n = App.Actualizacion.nuevos(); return n ? String(n) : ''; }
  function nombreMotor() { var m = App.E.estado && App.E.estado.motor; return m && m.tipo === 'opencode' ? 'OpenCode' : 'Claude Code'; }
  function subVisible(id) { var x = SUB[id]; return x && (!x.visible || x.visible()); }

  /* Las partes de Dispositivos: vincular (versión web) o el acceso desde el celular (app de escritorio), y los avisos de
     este teléfono (solo en la oficina instalada en el celular) */
  function partesDispositivos() {
    var r = [];
    if (App.Dispositivos && (!App.nativo.hay || App.nativo.remoto)) r.push(function (c) { App.Dispositivos.pintar(c); });
    if (App.Celular && App.nativo.hay && !App.nativo.remoto) r.push(function (c) { App.Celular.pintar(c); });
    if (App.Push && App.Push.disponible && App.Push.disponible()) r.push(function (c) { App.Push.pintar(c); });
    if (App.Simple) r.push(function (c) { App.Simple.pintarAjuste(c); });
    return r;
  }

  /* La lista: arriba lo de esta oficina y abajo lo de toda la app, sin mezclar. Submenú (`hijos`) solo donde se juntan
     varias cosas que se tocan poco; lo que se usa seguido va suelto y arriba en su grupo (bocetos/ajustes/reorganizacion.html). */
  var SECCIONES = [
    { id: 'general', grupo: 'oficina', texto: 'General', icono: 'edificio', pintar: generalYAvanzado },
    { id: 'secretaria', grupo: 'oficina', texto: 'Secretaría', icono: 'bandeja', visible: function () { return !!App.Secretaria; }, pintar: function (c) { App.Secretaria.pintar(c); } },
    /* lo que arma la familia para quien usa la vista simple (cuidado.js) */
    { id: 'cuidado', grupo: 'oficina', texto: 'Cuidado', icono: 'personas', visible: function () { return !!App.Cuidado; }, pintar: function (c) { App.Cuidado.pintarAjustes(c); } },
    { id: 'agentes', grupo: 'oficina', texto: 'Agentes', icono: 'personas', hijos: ['reglas', 'decisiones', 'hechos', 'trabajo'],
      ayuda: 'Qué tienen que respetar los agentes de esta oficina, dónde trabajan y qué hicieron.' },
    /* WhatsApp e Instagram están adentro de Conectores (SUB, «De la oficina») */
    { id: 'conectores', grupo: 'oficina', texto: 'Conectores', icono: 'enchufe', pintar: function (c) { conectores(c); } },
    { id: 'habilitados', grupo: 'oficina', texto: 'Skills y MCP', icono: 'chispa', pintar: habilitados },
    { id: 'agentesIA', grupo: 'app', texto: 'Agentes e IA', icono: 'chispa', hijos: ['motor', 'ia', 'permisos'], nota: nombreMotor,
      ayuda: 'Con qué corren los agentes, cuánto gastan y cuánto te consultan.' },
    { id: 'secretos', grupo: 'app', texto: 'Secretos', icono: 'llave', visible: function () { return !!App.Secretos; }, pintar: function (c) { App.Secretos.pintar(c); } },
    { id: 'voz', grupo: 'app', texto: 'Voz', icono: 'charla', visible: function () { return !!App.Voz; }, pintar: function (c) { App.Voz.pintar(c); } },
    { id: 'dispositivos', grupo: 'app', texto: 'Dispositivos', icono: 'telefono', visible: function () { return partesDispositivos().length > 0; },
      nota: function () { return App.Celular && App.nativo.hay && !App.nativo.remoto ? App.Celular.nota() : ''; },
      pintar: function (c) { juntar('Dispositivos', partesDispositivos())(c); } },
    /* Fecha y hora, y Actualizar (con el número de cambios nuevos, que sube a la fila Sistema) */
    { id: 'sistema', grupo: 'app', texto: 'Sistema', icono: 'ajustes', pintar: sistema,
      insignia: true, nota: function () { return hayActualizar() ? notaActualizar() : ''; } }
  ];
  /* dónde quedó cada sección de antes que ya no está en la lista (para App.Ajustes.abrir(id) desde otras partes) */
  var PADRE = { hora: 'sistema', actualizar: 'sistema', avisos: 'dispositivos', celular: 'dispositivos', avanzado: 'general', whatsapp: 'conectores', instagram: 'conectores' };
  SECCIONES.forEach(function (s) { (s.hijos || []).forEach(function (k) { PADRE[k] = s.id; }); });

  /* Varias secciones en una sola pantalla, una debajo de la otra: cada una dibuja en su propio bloque como si fuera la
     sección entera (su `crear` no vacía nada ni cambia el título). Al salir se avisa a todas. */
  function juntar(titulo, partes) {
    return function (crear) {
      var cierres = [];
      var base = crear({ titulo: titulo, alCerrar: function () { cierres.forEach(function (f) { if (f) f(); }); } });
      partes.forEach(function (pintar) {
        var caja = bloques();
        base.cuerpo.appendChild(caja);
        pintar(function (op) {
          cierres.push(op.alCerrar);
          return { enVentana: true, el: base.el, cuerpo: caja, pie: base.pie, titulo: function () {}, cerrar: base.cerrar, empujar: base.empujar, entrar: base.entrar };
        });
      });
    };
  }
  /* General: lo de la oficina y, plegado al pie, exportar, mudanza y borrar (lo que antes era «Avanzado») */
  function generalYAvanzado(crear) {
    juntar('General', [function (c) { App.editarOficina(c); }, pixelAjustes, islaAjustes, iconosAjustes, function (c) {
      var hj = c({});
      var adentro = bloques();
      hj.cuerpo.appendChild(h('details.aj-detalle', h('summary', 'Exportar, mudanza, tiempos y borrar'), adentro));
      avanzado(function () { return { enVentana: true, cuerpo: adentro, pie: hj.pie, titulo: function () {}, cerrar: hj.cerrar, empujar: hj.empujar }; });
    }])(crear);
  }
  /* «Mostrar la oficina pixel» (App.pixel): la maqueta del edificio de fondo. Solo en la compu; vale en este dispositivo. */
  function pixelAjustes(c) {
    if (App.movil || !App.pixel) return;
    var hj = c({});
    var sw = App.interruptor(App.pixel.ver(), function (si) {
      App.pixel.poner(si);
      if (App.Oficina && App.Oficina.pausar) App.Oficina.pausar(!si);
      window.dispatchEvent(new Event('resize'));   // la ventana cambia de forma (nav.js acomodar, dock.css)
      App.guardado(si ? 'La oficina pixel queda de fondo.' : 'Sin la oficina pixel: la app abre en Hablar.');
    }, 'Mostrar la oficina pixel');
    hj.cuerpo.appendChild(grupo(null, [App.ajuste('Mostrar la oficina pixel', 'El edificio con el equipo trabajando, de fondo. Apagado, la app abre en Hablar.', sw)], 'Vale en esta compu.'));
  }
  /* La isla de la app de escritorio (desktop/src/isla.ts): en Mac, prenderla y en qué pantalla va; en Windows, el panel
     de la bandeja. Lo guarda la app (isla.json en la compu), no la oficina: vale solo en esta compu. Sin app, nada. */
  function islaAjustes(c) {
    if (!App.nativo.hay || !App.nativo.isla) return;
    var hj = c({});
    var caja = h('div');
    hj.cuerpo.appendChild(caja);
    function guardar(cambio, texto) {
      App.nativo.isla('guardar', cambio).then(function (r) { if (r) { pintar(r); App.guardado(texto); } });
    }
    function pintar(cfg) {
      App.vaciar(caja);
      var mac = cfg.plataforma === 'darwin';
      var filas = [App.ajuste(mac ? 'Isla arriba' : 'Panel de la bandeja',
        mac ? 'En el notch o en el centro de la barra de menú: lo que te espera y un campo para pedirle algo. ⌥ Espacio la abre.'
          : 'El ícono de la bandeja abre lo que te espera y un campo para pedirle algo. Alt + Espacio lo abre. Apagado, abre la app.',
        App.interruptor(cfg.prendida, function (si) {
          guardar({ prendida: si }, si ? (mac ? 'La isla quedó prendida.' : 'El panel quedó prendido.') : (mac ? 'La isla quedó apagada.' : 'El panel quedó apagado.'));
        }, mac ? 'Isla arriba' : 'Panel de la bandeja'))];
      if (mac && cfg.prendida) {
        filas.push(App.ajuste('En qué pantalla', 'Con un monitor conectado.', App.elegir({
          forma: 'segmento', valor: cfg.pantalla, etiqueta: 'En qué pantalla',
          opciones: [{ valor: 'principal', titulo: 'La principal' }, { valor: 'mouse', titulo: 'Donde está el mouse' }],
          alCambiar: function (v) { guardar({ pantalla: v }, v === 'mouse' ? 'La isla va donde está el mouse.' : 'La isla va en la pantalla principal.'); }
        })));
      }
      caja.appendChild(grupo(null, filas, 'Vale en esta compu.'));
    }
    App.nativo.isla('leer').then(function (cfg) { if (cfg && (cfg.plataforma === 'darwin' || cfg.plataforma === 'win32')) pintar(cfg); });
  }
  /* Mac: el ícono de la app en el Dock, en la barra de menú o en los dos (desktop/src/iconos.ts). Lo guarda la app en la
     compu. Sin app, en Windows o en una versión vieja de la app, nada. */
  function iconosAjustes(c) {
    if (!App.nativo.hay || !App.nativo.iconos) return;
    App.nativo.iconos('leer').then(function (cfg) {
      if (!cfg) return;
      var hj = c({});
      var textos = { ambos: 'El ícono va en el Dock y en la barra de menú.', dock: 'El ícono va solo en el Dock.',
        barra: 'El ícono va solo en la barra de menú. Para abrir la ventana, tocalo ahí.' };
      hj.cuerpo.appendChild(grupo(null, [App.ajuste('Ícono de Oficina', 'Dónde se ve la app mientras está abierta.', App.elegir({
        forma: 'segmento', valor: cfg.donde, etiqueta: 'Ícono de Oficina',
        opciones: [{ valor: 'ambos', titulo: 'Los dos' }, { valor: 'dock', titulo: 'Solo el Dock' }, { valor: 'barra', titulo: 'Solo la barra' }],
        alCambiar: function (v) { App.nativo.iconos('guardar', v).then(function (r) { if (r) App.guardado(textos[r.donde]); }); }
      }))], 'Vale en esta compu.'));
    });
  }
  /* Sistema: Fecha y hora y, en la versión web, Actualizar (la versión y los cambios nuevos, a la vista) */
  function sistema(crear) {
    juntar('Sistema', hayActualizar() ? [fechaHora, actualizarWeb] : [fechaHora])(crear);
  }
  /* la fila de una sección de adentro: su ícono en el cuadradito de color, la nota y la flecha; al tocar se entra */
  function filaSub(x, hj) {
    var nota = x.nota ? x.nota() : '';
    return App.fila({ marca: h('span.aj-ico', { style: { background: COLORES[x.id] || '#8e8e93' } }, App.icono(x.icono)), titulo: x.texto, flecha: true,
      principal: nota ? h('small' + (x.insignia ? '.aj-insignia' : '.aj-sub-nota'), nota) : null,
      alTocar: function () { hj.entrar(x.id); } });
  }
  /* una sección que agrupa (Agentes, Agentes e IA): la lista de las de adentro */
  function submenu(s) {
    return function (crear) {
      var hj = crear({ titulo: s.texto });
      var filas = s.hijos.filter(subVisible).map(function (k) { return filaSub(SUB[k], hj); });
      hj.cuerpo.appendChild(lista(null, filas, s.ayuda));
    };
  }
  SECCIONES.forEach(function (s) { if (s.hijos) s.pintar = submenu(s); });
  /* cada sección con su ícono en un cuadradito de color, como Ajustes del Sistema y Ajustes de iOS */
  var COLORES = { general: '#8e8e93', secretaria: '#ff9f0a', agentes: '#5e5ce6', conectores: '#30b0c7', habilitados: '#af52de',
    whatsapp: '#30b85a', instagram: '#d6336c', agentesIA: '#ff375f', secretos: '#ff9500', voz: '#5e5ce6', dispositivos: '#32ade6', sistema: '#8e8e93',
    reglas: '#5e5ce6', decisiones: '#a2845e', hechos: '#34a37a', trabajo: '#0a84ff', motor: '#8e8e93', ia: '#ff375f', permisos: '#34c759', actualizar: '#0a84ff' };

  /* Sección «Modelos y consumo» (toda la app, PUT /api/preferencias): qué modelo usa cada proceso que no es un agente y
     cuánto gasta la IA. El modelo y el esfuerzo de cada agente se eligen en su ficha. Se guarda al elegir. */
  var PROCESOS = [
    { clave: 'creador', titulo: 'Creador', bajada: 'El de la recepción, que arma y cambia la oficina charlando.' },
    { clave: 'internos', titulo: 'Tareas de fondo', bajada: 'El bibliotecario (ordena y limpia la memoria), borradores de agentes nuevos, fichas e imágenes de la biblioteca y resúmenes de reuniones.' },
  ];
  /* qué modelo usa cada proceso no-agente; vale desde la próxima corrida */
  function cuerpoModelos(err) {
    var filas = [];
    var actual = Object.assign({}, (App.E.estado && App.E.estado.modelos) || {});
    function titulo(v) { var m = (App.MODELOS || []).filter(function (x) { return x.valor === v; })[0]; return m ? m.titulo : v; }
    PROCESOS.forEach(function (p) {
      var el = App.elegir({ forma: 'deslizador', etiqueta: p.titulo, valor: actual[p.clave],
        opciones: App.modeloOpciones(),
        alCambiar: function (v) { poner(p, v, false); } });
      function poner(p2, v, silencioso) {
        var antes = actual[p2.clave];
        var cuerpo = { modelos: {} }; cuerpo.modelos[p2.clave] = v;
        err.textContent = '';
        App.guardando(function () {
          return api().put('/api/preferencias', cuerpo).then(function (r) {
            if (App.E && App.E.estado) App.E.estado.modelos = r.modelos;
            actual = Object.assign({}, (App.E.estado && App.E.estado.modelos) || actual);
            el.poner(v);
            if (!silencioso) App.guardado(p2.titulo + ': ' + titulo(v) + '.', antes ? function () { el.poner(antes); poner(p2, antes, true); } : null);
          });
        }, { alFallar: function () { el.poner(actual[p2.clave]); } });
      }
      filas.push(App.ajuste(p.titulo, p.bajada, el));
    });
    return filas;
  }

  /* esfuerzo y opciones de consumo por defecto para todo lo que usa la IA (charlas, reuniones, tareas, flujos, consultas).
     El esfuerzo de un agente (su ficha) le gana, y cada charla o reunión nueva puede cambiarlos para sí. */
  function cuerpoConsumo(err) {
    /* guarda varias claves juntas (el nivel de ahorro fija cuatro); deshacer vuelve a las de antes */
    function guardar(cambios, texto) {
      var ia = App.iaApp(), antes = {};
      Object.keys(cambios).forEach(function (k) { antes[k] = ia[k]; });
      err.textContent = '';
      App.guardando(function () {
        return api().put('/api/preferencias', { ia: cambios }).then(function (r) {
          if (App.E && App.E.estado) App.E.estado.ia = r.ia;
          sincronizar();
          App.guardado(texto + '.', function () { guardar(antes, texto + ' (deshecho)'); });
        });
      }, { alFallar: sincronizar });
    }
    function uno(k, v, texto) { var c = {}; c[k] = v; guardar(c, texto); }
    var ia = App.iaApp(), controles = [];
    var esf = App.elegir({ forma: 'deslizador', etiqueta: 'Esfuerzo', valor: ia.esfuerzo,
      opciones: App.ESFUERZOS.map(function (m) { return { valor: m.valor, titulo: m.titulo, sub: m.sub, aparte: m.valor === '' }; }),
      alCambiar: function (v) { uno('esfuerzo', v, 'Esfuerzo: ' + App.tituloEsfuerzo(v)); } });
    /* un nivel de ahorro en vez de cuatro decisiones; el detalle queda plegado para quien quiera elegir cada una */
    var filasDetalle = h('div.aj-filas');
    var detalle = h('details.aj-detalle', h('summary', 'Elegir cada opción por separado'), filasDetalle);
    var ahorro = App.controlAhorro(App.ahorroDe(ia), function (a) {
      var nivel = App.AHORROS.filter(function (x) { return x.valor === a; })[0];
      if (nivel) guardar(nivel.ia, 'Ahorro de tokens: ' + nivel.titulo.toLowerCase());
      else { detalle.open = true; sincronizar(); }
    });
    App.OPCIONES_IA.forEach(function (o) {
      var el = App.controlOpcionIA(o, ia[o.clave], function (v) { uno(o.clave, v, o.titulo + ': ' + App.tituloOpcionIA(o, v)); });
      controles.push({ clave: o.clave, el: el });
      filasDetalle.appendChild(App.ajuste(o.titulo, o.sub, el));
    });
    if (App.ahorroDe(ia) === 'medida') detalle.open = true;
    function sincronizar() {
      var x = App.iaApp();
      esf.poner(x.esfuerzo);
      ahorro.poner(App.ahorroDe(x));
      controles.forEach(function (c) { c.el.poner(x[c.clave]); });
    }
    return [grupo('Consumo', [
      App.ajuste('Esfuerzo', 'Cuánto piensa antes de responder. Lo que piensa se cobra como texto escrito: para el día a día, Bajo o Medio alcanza.', esf),
      App.ajuste('Ahorro de tokens', 'Cuánto contexto lee y cuántas herramientas tiene a mano en cada paso. Más ahorro, menos gasto, pero sabe y puede hacer menos sin que se lo pidas.', ahorro)]), detalle];
  }

  /* la sección junta las dos cosas: qué modelo usa cada proceso y cuánto gasta la IA (son todo preferencias de IA de la app) */
  function iaAjustes(crear) {
    var hj = crear({ titulo: 'Modelos y consumo' });
    var err = h('div.error-txt');
    App.add(hj.cuerpo,
      grupo('Modelos', cuerpoModelos(err), 'Qué modelo usa cada parte de la app y cuánto gasta la IA. El modelo y el esfuerzo de cada agente se eligen en su ficha, y cada charla o reunión nueva lo puede cambiar para sí.'),
      cuerpoConsumo(err), err);
  }

  /* ---------------- motor de agentes (docs/plan-motores.md) ----------------
     Quién corre a los agentes: Claude Code (la suscripción de la persona) u OpenCode con la clave de un proveedor. Se
     guarda con PUT /api/preferencias {motor} y vale desde la próxima corrida; GET /api/motor dice si OpenCode está listo
     y POST /api/motor/probar hace una corrida mínima. La clave no pasa por acá: va en Ajustes › Secretos. */
  function motorAjustes(crear) {
    var hj = crear({ titulo: 'Motor de agentes' });
    var err = h('div.error-txt');
    var m = Object.assign({}, (App.E.estado && App.E.estado.motor) || { tipo: 'claude-code', proveedor: 'openrouter', modelos: {}, secreto: 'openrouter', url: '' });
    var precios = {};
    var INTRO_MOTOR = 'Vale desde la próxima corrida; lo que ya está corriendo termina con el de antes.';
    var estado = h('div.aj-grupo.aj-motor-estado', h('div.ayuda', INTRO_MOTOR));
    var instalar = h('div.aj-grupo');
    var detalle = bloques();
    var sondeo = null;
    /* `campo`: el campo de texto que se guardó al salir de él (la línea «Guardando…» va debajo) */
    function guardar(cambios, texto, campo) {
      err.textContent = '';
      return App.guardando(function () {
        return api().put('/api/preferencias', { motor: cambios }).then(function (r) {
          if (App.E && App.E.estado) App.E.estado.motor = r.motor;
          m = Object.assign({}, r.motor);
          if (texto) App.guardado(texto + '.');
          refrescar();
          // las etiquetas de modelo de toda la app (ficha, charla, reuniones) dicen el modelo de cada nivel
          if (App.cargarNiveles) App.cargarNiveles();
        });
      }, { campo: campo || null });
    }
    function refrescar() {
      api().get('/api/motor').then(function (r) {
        var oc = r.opencode || {};
        precios = {};
        (r.niveles || []).forEach(function (n) { precios[n.nivel] = n; });
        if (App.E) App.E.motorNiveles = r.niveles || [];
        Object.keys(notasNivel).forEach(function (k) { notasNivel[k](); });
        var txt = m.tipo !== 'opencode' ? (r.claude && r.claude.instalado ? 'Los agentes corren con Claude Code y tu suscripción.' : 'No encontré Claude Code en esta compu.')
          : oc.listo ? (oc.instalacion && oc.instalacion.instalado && /[\\/]opencode[\\/]bin[\\/]/.test(oc.binario || '') ? 'OpenCode ' + oc.instalacion.version + ' (el de la app) listo.' : 'OpenCode listo (' + oc.binario + ').') + ' Usá «Probar» para ver que la clave y el modelo andan.'
          : (oc.falta || 'Falta configurar OpenCode.');
        var falta = m.tipo === 'opencode' ? !oc.listo : !(r.claude && r.claude.instalado);
        /* lo que falta es una advertencia (no un error): en caja; si está todo bien, una línea de ayuda */
        App.add(App.vaciar(estado), falta ? [App.avisoCaja('aviso', txt), h('div.ayuda', INTRO_MOTOR)] : h('div.ayuda', txt + ' ' + INTRO_MOTOR));
        /* sin sesión de Claude (celular, navegador de otra máquina, Docker): el botón para iniciarla también vive acá, por si se dijo «Ahora no» */
        if (m.tipo !== 'opencode' && App.LoginClaude && App.LoginClaude.falta(App.E && App.E.estado)) estado.insertBefore(App.LoginClaude.aviso(), estado.firstChild);
        pintarInstalar(oc);
      }).catch(function () {});
    }
    /* «Instalar OpenCode»: la app baja la versión probada (verificada) a su carpeta; mientras baja, se consulta cada segundo */
    function pintarInstalar(oc) {
      instalar.textContent = '';
      var ins = oc.instalacion;
      if (m.tipo !== 'opencode' || !ins) return;
      clearTimeout(sondeo);
      if (ins.instalando) {
        App.add(instalar, App.avisoCaja('info', 'Bajando OpenCode ' + ins.version + '… ' + Math.round((ins.progreso || 0) * 100) + '%', { giro: true }));
        sondeo = setTimeout(refrescar, 1000);
        return;
      }
      if (ins.error) App.add(instalar, App.avisoCaja('error', 'No se pudo instalar: ' + ins.error));
      if (ins.instalado) return;
      if (!ins.soportada) { if (!oc.binario) App.add(instalar, App.avisoCaja('aviso', 'OpenCode no tiene versión para esta compu: instalalo a mano y decile a la app dónde está.')); return; }
      var b = h('button.btn.primario.chico', { type: 'button', onclick: function () {
        b.disabled = true;
        api().post('/api/motor/instalar', {}).then(function (r) { pintarInstalar(r.opencode || {}); }).catch(function (e) { err.textContent = e.message; b.disabled = false; });
      } }, 'Instalar OpenCode ' + ins.version);
      App.add(instalar, h('div.aj-filas', App.ajuste(oc.binario ? 'OpenCode de la app' : 'Instalar OpenCode',
        oc.binario ? 'Usás el OpenCode de tu compu. La app puede instalar el suyo (la versión probada con la oficina, ~80 MB), que queda aparte y se usa en su lugar.'
          : 'La app baja la versión probada con la oficina (~80 MB, una sola vez) y la guarda en su carpeta. No hace falta la terminal.', b)));
    }
    var tipo = App.elegir({ forma: 'lista', etiqueta: 'Motor', valor: m.tipo, opciones: [
      { valor: 'claude-code', titulo: 'Claude Code', sub: 'Con tu suscripción de Claude. Tiene todo: conectores de claude.ai, tus skills y MCP, el medidor del plan.' },
      { valor: 'opencode', titulo: 'OpenCode', sub: 'Con la clave de un proveedor (OpenRouter, OpenAI…) y el modelo que elijas. Sin conectores de claude.ai ni medidor del plan.' },
    ], alCambiar: function (v) { guardar({ tipo: v }, v === 'opencode' ? 'Los agentes van a correr con OpenCode' : 'Los agentes van a correr con Claude Code').then(pintarDetalle); } });
    /* un modelo por nivel y por motor: lo que se elige en la app (en la ficha de cada agente, en cada charla y en
       Ajustes › Modelos) es Rápido, Equilibrado, Potente o Por defecto, y cada motor lo traduce con su tabla. Con OpenCode,
       sugerencias de la lista de OpenRouter (los que usan herramientas). */
    var notasNivel = {};
    var lista = h('datalist', { id: 'motor-modelos' });
    var listaCargada = false;
    function cargarLista() {
      if (listaCargada || m.proveedor !== 'openrouter') return;
      listaCargada = true;
      api().get('/api/motor/modelos').then(function (r) {
        App.vaciar(lista);
        (r.modelos || []).slice(0, 300).forEach(function (x) {
          var p = x.precio ? ' · US$' + x.precio.entrada.toFixed(2) + ' / ' + x.precio.salida.toFixed(2) : '';
          lista.appendChild(h('option', { value: x.id }, (x.nombre || x.id) + p));
        });
      }).catch(function () { listaCargada = false; });
    }
    var NIVELES_MOTOR = [
      { nivel: 'rapido', titulo: 'Rápido', bajada: 'Cosas simples y procesos de fondo baratos.' },
      { nivel: 'equilibrado', titulo: 'Equilibrado', bajada: 'El de casi todo (y «por defecto» con OpenCode).' },
      { nivel: 'potente', titulo: 'Potente', bajada: 'Trabajos difíciles. El que más gasta.' },
    ];
    /* con Claude Code: qué modelo de Claude es cada nivel (un alias como haiku, sonnet u opus, o un id completo) */
    var CLAUDE_POR_DEFECTO = { rapido: 'haiku', equilibrado: 'sonnet', potente: 'opus' };
    /* un desplegable de verdad (no un campo con sugerencias, que solo muestra lo que coincide con lo escrito): los alias,
       los ids completos y «Otro…» para escribir uno a mano (lo que no está en la lista se muestra así) */
    var MODELOS_CLAUDE = [
      { valor: 'haiku', titulo: 'Haiku (el último)' }, { valor: 'sonnet', titulo: 'Sonnet (el último)' }, { valor: 'opus', titulo: 'Opus (el último)' },
      { valor: 'claude-haiku-5-5', titulo: 'Haiku 5.5' }, { valor: 'claude-sonnet-5-5', titulo: 'Sonnet 5.5' },
      { valor: 'claude-opus-5-5', titulo: 'Opus 5.5' }, { valor: 'claude-fable-5-2', titulo: 'Fable 5.2' },
    ];
    var OTRO = '__otro__';
    /* el desplegable: un botón con el modelo elegido que abre la lista entera (App.menu: en el celular, hoja de acciones) */
    function campoNivelClaude(n) {
      var actual = (m.claude || {})[n.nivel] || CLAUDE_POR_DEFECTO[n.nivel];
      var enOtro = !MODELOS_CLAUDE.some(function (x) { return x.valor === actual; });
      var txt = h('span.aj-desplegable-txt');
      var sel = h('button.btn.chico.aj-desplegable', { type: 'button', 'aria-haspopup': 'menu', 'aria-label': n.titulo + ': modelo de Claude',
        onclick: function () {
          App.menu(sel, MODELOS_CLAUDE.map(function (x) {
            return { texto: x.titulo, icono: !enOtro && x.valor === actual ? 'ok' : null, accion: function () { enOtro = false; otro.hidden = true; poner(x.valor); } };
          }).concat(['-', { texto: 'Otro…', icono: enOtro ? 'ok' : null, nota: 'escribir el id', accion: function () {
            enOtro = true; pintarSel(); otro.hidden = false; otro.focus();
          } }]));
        } }, txt, App.icono('abajo'));
      var otro = h('input.campo.aj-modelo-otro', { value: enOtro ? actual : '', placeholder: 'claude-…', spellcheck: 'false', autocomplete: 'off',
        'aria-label': n.titulo + ': id del modelo' });
      otro.hidden = !enOtro;
      function pintarSel() {
        var x = MODELOS_CLAUDE.filter(function (y) { return y.valor === actual; })[0];
        txt.textContent = enOtro ? 'Otro…' : x ? x.titulo : actual;
      }
      function poner(v, campo) {
        actual = v || CLAUDE_POR_DEFECTO[n.nivel]; pintarSel();
        var c = { claude: {} }; c.claude[n.nivel] = actual;
        guardar(c, n.titulo + ': ' + actual, campo);
      }
      otro.addEventListener('change', function () { if (otro.value.trim()) poner(otro.value.trim(), otro); });
      pintarSel();
      return App.ajuste(n.titulo, n.bajada.replace(' (y «por defecto» con OpenCode)', ''), h('div.aj-modelo', sel, otro));
    }
    function campoNivel(n) {
      var i = h('input.campo', { value: (m.modelos || {})[n.nivel] || '', placeholder: 'proveedor/modelo', spellcheck: 'false', autocomplete: 'off', list: 'motor-modelos' });
      i.addEventListener('focus', cargarLista);
      i.addEventListener('change', function () { var c = { modelos: {} }; c.modelos[n.nivel] = i.value.trim(); guardar(c, n.titulo + ': ' + (App.modeloCorto ? App.modeloCorto(i.value.trim()) : i.value.trim()), i); });
      var nota = h('span.aj-nota-nivel');
      notasNivel[n.nivel] = function () {
        var x = precios[n.nivel];
        nota.textContent = x && x.precio ? 'US$' + x.precio.entrada.toFixed(2) + ' entrada · US$' + x.precio.salida.toFixed(2) + ' salida, por millón de tokens' + (x.contexto ? ' · ventana de ' + Math.round(x.contexto / 1000) + ' mil' : '') + '.'
          : m.proveedor === 'openrouter' ? 'No encontré ese modelo en OpenRouter.' : '';
      };
      notasNivel[n.nivel]();
      return App.ajuste(n.titulo, h('span', n.bajada, ' ', nota), i);
    }
    function campo(clave, ph, ayuda) {
      var i = h('input.campo', { value: m[clave] || '', placeholder: ph, spellcheck: 'false', autocomplete: 'off' });
      i.addEventListener('change', function () { var c = {}; c[clave] = i.value.trim(); guardar(c, 'Guardado', i); });
      return App.ajuste(ayuda[0], ayuda[1], i);
    }
    function pintarDetalle() {
      detalle.textContent = '';
      if (m.tipo !== 'opencode') {
        App.add(detalle, grupo('Modelos', NIVELES_MOTOR.map(campoNivelClaude), 'Qué modelo de Claude usa cada nivel. «Por defecto» es el que tengas elegido en tu Claude Code.'));
        return;
      }
      /* dos proveedores con nombre propio (no un sí o no): control partido */
      var prov = App.elegir({ forma: 'segmento', etiqueta: 'Proveedor', valor: m.proveedor, opciones: [
        { valor: 'openrouter', titulo: 'OpenRouter' }, { valor: 'openai', titulo: 'Compatible con OpenAI' }],
        alCambiar: function (v) { guardar({ proveedor: v }, 'Proveedor: ' + (v === 'openrouter' ? 'OpenRouter' : 'compatible con OpenAI')).then(pintarDetalle); } });
      App.add(detalle,
        grupo(null, [App.ajuste('Proveedor', null, prov), m.proveedor === 'openai' ? campo('url', 'https://api.openai.com/v1', ['Dirección', 'La URL base de la API (termina en /v1).']) : null],
          'OpenRouter da cientos de modelos con una sola clave. «Compatible con OpenAI» sirve para OpenAI, Groq, un Ollama local y cualquiera que hable igual.'),
        grupo('Modelos', [lista].concat(NIVELES_MOTOR.map(campoNivel))));
      var resultado = h('div.ayuda.aj-probar-res');
      var probar = h('button.btn.chico', { type: 'button', onclick: function () {
        probar.disabled = true; resultado.textContent = 'Probando los tres modelos…';
        api().post('/api/motor/probar', {}).then(function (r) {
          App.vaciar(resultado);
          (r.niveles || []).forEach(function (x) {
            var t = (App.NIVELES[x.nivel] || x.nivel) + ' (' + App.modeloCorto(x.modelo) + '): ' + (x.ok ? 'anduvo en ' + (x.ms / 1000).toFixed(1) + ' s.' : 'no anduvo: ' + x.error);
            resultado.appendChild(h('div' + (x.ok ? '' : '.error-txt'), t));
          });
        }).catch(function (e) { resultado.textContent = e.message; }).then(function () { probar.disabled = false; });
      } }, 'Probar');
      App.add(detalle, App.seccion('Conexión', [h('div.aj-filas',
        campo('secreto', 'openrouter', ['Clave', 'El nombre del secreto de Ajustes › Secretos que tiene la clave (el primer campo). La clave nunca se muestra ni la ven los agentes.']),
        campo('bin', 'el de la app', ['Dónde está OpenCode', 'Vacío: el que instaló la app y, si no hay, el de tu compu. Solo para usar otro.'])), resultado], { accion: probar }));
    }
    App.add(hj.cuerpo,
      h('div.aj-grupo', tipo, estado),
      instalar, detalle, err);
    pintarDetalle();
    refrescar();
  }

  /* ---------------- skills, MCP y conectores habilitados (habilitados.ts) ----------------
     Dos niveles: la oficina habilita (PUT /api/oficina/ia) y cada agente elige dentro de eso en su ficha (o hereda).
     `selector` sirve para los dos: un interruptor «todo / solo lo elegido» y, si se eligen, chips con el catálogo.
     op: {etiqueta, opciones: [{valor, titulo, sub?}], valor: lista | undefined (= todo/hereda), todo: {titulo, sub},
          algunas: {titulo, sub}, vacio: texto si no hay catálogo, alCambiar(lista | null)} */
  function selector(op) {
    var lista = op.valor ? op.valor.slice() : null;
    var opciones = op.opciones.slice();
    // lo elegido que ya no está en el catálogo igual se ve (y se puede sacar)
    (lista || []).forEach(function (v) { if (!opciones.some(function (o) { return o.valor === v; })) opciones.push({ valor: v, titulo: v, sub: 'Ya no aparece en tu Claude Code' }); });
    var caja = h('div.sel-hab');
    var chips = null;
    var modo = App.elegir({ forma: 'interruptor', etiqueta: op.etiqueta, valor: lista ? 'algunas' : 'todo',
      opciones: [{ valor: 'todo', titulo: op.todo.titulo, sub: op.todo.sub }, { valor: 'algunas', titulo: op.algunas.titulo, sub: op.algunas.sub }],
      alCambiar: function (v) {
        // al pasar a «solo algunas» arranca con todo marcado: de ahí se sacan las que sobran
        lista = v === 'todo' ? null : opciones.map(function (o) { return o.valor; });
        pintar(); op.alCambiar(lista ? lista.slice() : null);
      } });
    function pintar() {
      if (chips) chips.remove();
      chips = null;
      if (!lista) return;
      chips = opciones.length
        ? App.elegir({ forma: 'chips', multiple: true, etiqueta: op.etiqueta, valor: lista, opciones: opciones,
            alCambiar: function (v) { lista = v; op.alCambiar(v.slice()); } })
        : h('div.ayuda', op.vacio || 'No hay nada para elegir.');
      caja.appendChild(chips);
    }
    App.add(caja, modo);
    pintar();
    caja.poner = function (v) { lista = v ? v.slice() : null; modo.poner(lista ? 'algunas' : 'todo'); pintar(); };
    return caja;
  }
  /* opciones del catálogo de Claude Code: «plugin:skill» se muestra como «skill» (el nombre completo, en el title) */
  function opcionesNombres(l) { return (l || []).map(function (s) { return { valor: s, titulo: s.replace(/^[^:]+:/, ''), sub: s }; }); }

  var TIPOS_HAB = {
    skills: { titulo: 'Skills', uno: 'skill', ayuda: 'Las skills y plugins de tu Claude Code que pueden usar los agentes de esta oficina. Cada una suma su descripción en cada paso.' },
    mcp: { titulo: 'Servidores MCP', uno: 'servidor', ayuda: 'Los MCP que instalaste en Claude Code. Cada uno suma sus herramientas en cada paso.' },
    conectores: { titulo: 'Conectores', uno: 'conector', ayuda: 'Lo que no habilites acá no lo usa ningún agente, aunque se lo hayas asignado.' }
  };
  function habilitados(crear) {
    var hj = crear({ titulo: 'Skills y MCP' });
    App.add(hj.cuerpo, App.notaSoloClaude('Son las skills y los MCP instalados en tu Claude Code. Con OpenCode los agentes usan solo las skills propias de la oficina.'));
    var err = h('div.error-txt');
    var zona = h('div.aj-grupo', App.cargando('Trayendo lo que tenés en Claude Code…'));
    App.add(hj.cuerpo, zona, err);
    var cola = Promise.resolve();
    function guardar(clave, v, el, antes) {
      var cuerpo = {}; cuerpo[clave] = v;
      err.textContent = '';
      cola = cola.then(function () {
        return App.guardando(function () {
          return put('/api/oficina/ia', cuerpo).then(function (r) {
            App.actualizar(r.oficina);
            var t = TIPOS_HAB[clave];
            App.guardado(t.titulo + ': ' + (v ? (v.length ? 'solo ' + v.length + ' de la lista' : 'nada habilitado') : 'sin tope') + '.', function () {
              var c2 = {}; c2[clave] = antes === undefined ? null : antes;
              App.guardando(function () { return put('/api/oficina/ia', c2).then(function (r2) { App.actualizar(r2.oficina); el.poner(antes); }); });
            });
          });
        }, { alFallar: function () { el.poner(antes); } });
      });
    }
    function fila(clave, opciones, vacio) {
      var t = TIPOS_HAB[clave];
      var ia = (App.E.oficina && App.E.oficina.ia) || {};
      var el = selector({ etiqueta: t.titulo, opciones: opciones, valor: ia[clave], vacio: vacio,
        todo: { titulo: 'Todos', sub: 'Cada ' + t.uno + ' que tengas, también los que agregues después' },
        algunas: { titulo: 'Solo los que elijas', sub: 'Los que no marques no llegan a ningún agente de la oficina' },
        alCambiar: function (v) { var antes = (((App.E.oficina && App.E.oficina.ia) || {})[clave]); guardar(clave, v, el, antes); } });
      return App.ajuste(t.titulo, t.ayuda, el);
    }
    Promise.all([
      api().get('/api/skills').catch(function () { return { skills: [], mcp: [] }; }),
      api().get('/api/conectores').catch(function () { return { servidores: [] }; })
    ]).then(function (rs) {
      App.vaciar(zona);
      recordarTitulos(rs[1].servidores);
      var cx = (rs[1].servidores || []).map(function (s) {
        return { valor: s.nombre, titulo: s.titulo || nombreServidor(s.nombre), sub: s.origen === 'mcp' ? (s.disponible ? 'MCP agregado' : 'MCP agregado · no anda') : s.disponible ? 'De tu cuenta de Claude' : 'No disponible · conectalo en claude.ai' };
      });
      App.add(zona, h('div.aj-filas',
        fila('skills', opcionesNombres(rs[0].skills), 'No encontré skills instaladas en tu Claude Code.'),
        fila('mcp', opcionesNombres(rs[0].mcp).map(function (o) { o.titulo = nombreServidor(o.sub.replace(/^plugin:[^:]+:/, '')); return o; }),
          'Todavía no vi servidores MCP de tu Claude Code. Aparecen después de la primera charla con un agente.'),
        fila('conectores', cx, rs[1].detectando ? 'Mirando tus conectores de claude.ai…' : 'No hay conectores detectados. Actualizá la lista en Ajustes › Conectores.')),
        h('div.ayuda', 'Lo que habilites acá es lo único que pueden usar los agentes de esta oficina. En la ficha de cada agente (Permisos) podés acotarlo más.'));
    });
  }

  /* ---------- carpetas de trabajo: donde los agentes trabajan (un repo, por ejemplo) y desde donde la app muestra ----------
     No es conocimiento: eso es la Biblioteca. Acá el agente lee y escribe, y el chat dibuja lo que deja ahí. */
  var TODA = '*oficina*';
  function quienesDe(c) {
    var al = c.alcance;
    if (!al || al === 'oficina') return 'Todos los agentes';
    var ags = (App.E.oficina && App.E.oficina.agentes) || [];
    var nom = function (id) { var a = ags.find(function (x) { return x.id === id; }); return a ? a.nombre : id; };
    if (al.agentes) return al.agentes.map(nom).join(', ');
    if (al.departamentos) {
      var ds = (App.E.oficina && App.E.oficina.departamentos) || [];
      return al.departamentos.map(function (id) { var d = ds.find(function (x) { return x.id === id; }); return d ? d.nombre : id; }).join(', ');
    }
    return '';
  }
  /* agrega una carpeta de trabajo (elige la persona, arrancando en `inicio`); devuelve la carpeta o null */
  App.agregarCarpetaTrabajo = function (inicio, alcance) {
    return App.elegirCarpeta('Carpeta de trabajo', { inicio: inicio, crear: true }).then(function (ruta) {
      if (!ruta) return null;
      return api().post('/api/carpetas-trabajo', { ruta: ruta, alcance: alcance || 'oficina' }).then(function (r) {
        return App.recargarOficina().then(function () {
          App.guardado('Los agentes ya pueden trabajar en ' + App.humano.carpeta(r.carpeta.ruta) + '.');
          return r.carpeta;
        });
      });
    }).catch(function (e) { App.fallo(e); return null; });
  };
  function carpetasTrabajo(crear) {
    var hj = crear({ titulo: 'Carpetas de trabajo' });
    var zona = bloques(), err = h('div.error-txt');
    var agregar = h('button.btn', { type: 'button', onclick: function () { App.agregarCarpetaTrabajo().then(function (c) { if (c) pintar(); }); } }, App.icono('mas'), 'Agregar carpeta…');
    var AYUDA = 'Carpetas de tu compu donde los agentes trabajan (un proyecto de código, por ejemplo) y desde donde la app te muestra lo que hacen: imágenes, páginas y archivos. No se suman a la Biblioteca.';
    App.add(hj.cuerpo, zona, err);
    function cambiar(c, valor) {
      var alcance = !valor.length || valor.indexOf(TODA) >= 0 ? 'oficina' : { agentes: valor };
      var antes = c.alcance || 'oficina';
      err.textContent = '';
      return App.guardando(function () {
        return api().patch('/api/carpetas-trabajo/' + encodeURIComponent(c.id), { alcance: alcance })
          .then(function () { return App.recargarOficina(); }).then(function () {
            pintar();
            App.guardado('Guardado: ' + (alcance === 'oficina' ? 'trabajan todos' : 'trabajan ' + valor.length + (valor.length === 1 ? ' agente' : ' agentes')) + '.', function () {
              App.guardando(function () { return api().patch('/api/carpetas-trabajo/' + encodeURIComponent(c.id), { alcance: antes }).then(function () { return App.recargarOficina(); }).then(pintar); });
            });
          });
      }, { alFallar: pintar });
    }
    function quitar(c) {
      App.confirmar('¿Dejar de trabajar en esta carpeta?', 'Los agentes ya no van a poder leer ni escribir en ' + App.humano.carpeta(c.ruta) + '. La carpeta y sus archivos no se tocan.', 'Quitar', true).then(function (ok) {
        if (!ok) return;
        api().del('/api/carpetas-trabajo/' + encodeURIComponent(c.id)).then(function () { return App.recargarOficina(); }).then(pintar).catch(App.fallo);
      });
    }
    /* quién trabaja ahí: una pantalla de adentro (en la compu, una hoja encima) con los agentes; se guarda al tocar */
    function elegirQuien(c) {
      var al = c.alcance, actual = al && al.agentes ? al.agentes.slice() : [TODA];
      var ags = (App.E.oficina && App.E.oficina.agentes) || [];
      var hp = App.empujar(hj, { titulo: 'Quién trabaja en ' + App.humano.carpeta(c.ruta), ancho: 520 });
      var quien = App.elegir({ etiqueta: 'Quién trabaja ahí', forma: 'chips', multiple: true, valor: actual,
        opciones: [{ valor: TODA, titulo: 'Todos' }].concat(ags.map(function (a) { return { valor: a.id, titulo: a.nombre, retrato: a }; })),
        alCambiar: function (v) {
          // «Todos» y los agentes sueltos se excluyen: lo último que se tocó manda
          var nuevo = v.indexOf(TODA) >= 0 && actual.indexOf(TODA) < 0 ? [TODA] : v.filter(function (x) { return x !== TODA; });
          actual = nuevo.length ? nuevo : [TODA];
          quien.poner(actual);
          cambiar(c, actual);
        } });
      App.add(hp.cuerpo, h('div.aj-grupo', quien, h('div.ayuda', al && al.departamentos ? 'Hoy: ' + quienesDe(c) + '. ' : '', 'Se guarda al tocar.')));
      App.add(hp.pie, App.boton.listo(hp));
    }
    function fila(c) {
      return App.fila({ marca: 'carpeta', titulo: App.humano.carpeta(c.ruta), title: c.ruta, sub: 'Trabajan: ' + quienesDe(c),
        estado: c.existe === false ? estadoConexion('error', 'No se encuentra') : null,
        alTocar: function () { elegirQuien(c); },
        mas: [{ texto: 'Quién trabaja ahí', icono: 'personas', accion: function () { elegirQuien(c); } },
          App.nativo.disco ? { texto: 'Mostrar ' + App.nativo.enExplorador, icono: 'abrir', accion: function () { App.nativo.revelar(c.ruta); } } : null,
          '-', { texto: 'Quitar', icono: 'papelera', peligro: true, accion: function () { quitar(c); } }].filter(Boolean) });
    }
    function pintar() {
      var cs = (App.E.oficina && App.E.oficina.carpetasTrabajo) || [];
      if (!cs.length) {
        App.add(App.vaciar(zona), App.vacio('carpeta', 'Todavía no hay carpetas de trabajo', 'Los agentes trabajan solo dentro de la carpeta de la oficina. Agregá una de tu compu (un proyecto de código, por ejemplo) para que trabajen ahí.', [agregar]));
        return;
      }
      api().get('/api/carpetas-trabajo').then(function (r) {
        App.add(App.vaciar(zona), lista(null, (r.carpetas || []).map(fila), AYUDA), h('div', agregar));
      }).catch(function (e) { err.textContent = e.message; });
    }
    pintar();
  }

  function avanzado(crear) {
    var hj = crear({ titulo: 'Avanzado' });
    function fila(titulo, bajada, boton, accion, peligro) {
      return App.ajuste(titulo, bajada, h('button.btn.chico' + (peligro ? '.peligro' : ''), { type: 'button', onclick: accion }, boton));
    }
    App.add(hj.cuerpo,
      grupo(null, [fila('Exportar oficina', 'Un archivo .zip para compartir esta oficina.', 'Exportar…', function () { App.exportarOficina(); }),
        fila('Mudanza a otra compu', 'La oficina, sus conversaciones y tus ajustes, con contraseña.', 'Armar…', function () { App.exportarMudanza(); })]),
      grupo(null, [fila('Limpiar charlas viejas', 'Borra las charlas que no tienen mensajes hace un tiempo.', 'Limpiar…', function () { App.limpiarCharlas(); })]),
      // cuánto tarda en abrir la oficina en cada lado (tiempos.js, backend/src/tiempos.ts)
      App.Tiempos ? grupo(null, [fila('Tiempos de arranque', 'Cuánto tardó en abrir la oficina las últimas veces, y en qué.', 'Ver…', function () { App.Tiempos.ver(hj); })]) : null,
      // conectada a una oficina remota no se borra desde acá (docs/plan-oficina-remota.md)
      App.nativo.remoto ? null : grupo(null, [fila('Borrar oficina', 'Se borran sus conversaciones y tareas, y su carpeta del disco.', 'Borrar…', function () { App.borrarOficina(); }, true)], 'No se puede deshacer. La app tiene una sola oficina: para empezar otra, primero borrá esta.'));
  }

  /* Sección «Actualizar» (solo la versión web, GET/POST /api/actualizacion): trae lo último de la rama del clon
     (normalmente main), recompila y reinicia el servidor con actualizar.sh. Mientras tanto la oficina queda en obra
     (App.Obra, obra.js), que pregunta cada 2 s y recarga la página cuando vuelve con otro commit. */
  /* Ajustes › Actualizar (solo la versión web, servida desde un clon con actualizar.sh), como «Actualización de software»
     de iOS: una sola caja con la versión que tenés y, si hay, los cambios nuevos con «Actualizar ahora» debajo. Abajo,
     cuándo se buscó y «Buscar de nuevo». Que hay cambios se ve también afuera: el número en la fila «Actualizar» de
     Ajustes, en el botón de Ajustes del riel y en «Más» del celular (App.Actualizacion). */
  function actualizarWeb(crear) {
    var vivo = true;
    var hj = crear({ titulo: 'Actualizar', alCerrar: function () { vivo = false; } });
    var err = h('div.error-txt');
    /* tono: 'info' (algo que pasa), 'aviso' (hay que hacer algo antes), 'error' (falló) */
    function aviso(tono, titulo, texto, extra) { return App.avisoCaja(tono, [h('b', titulo), texto ? ' ' + texto : null, extra || null], { giro: tono === 'info' }); }
    function salida(txt) { return h('details.act-salida', h('summary', 'Ver lo que pasó'), h('pre', txt)); }
    function cargar() {
      if (!vivo) return;
      App.add(App.vaciar(hj.cuerpo), App.cargando('Buscando cambios…'));
      App.Actualizacion.consultar().then(function (r) { if (vivo) pintar(r); }).catch(function (e) {
        if (!vivo) return;
        App.add(App.vaciar(hj.cuerpo), e.status === 404
          ? App.avisoCaja('aviso', [h('b', 'Esta instalación no se actualiza desde acá.'), ' El servidor no corre desde un clon del repo con actualizar.sh.'])
          : h('div.aj-grupo', aviso('error', 'No pude buscar cambios.', e.message), pie(null)));
      });
    }
    /* «Buscado recién · Buscar de nuevo» */
    function pie(r) {
      return h('div.ayuda', r && r.buscado ? 'Buscado ' + App.hace(r.buscado) + ' · ' : null,
        h('button.enlace', { type: 'button', onclick: function () { cargar(); } }, 'Buscar de nuevo'));
    }
    function pintar(r) {
      App.vaciar(hj.cuerpo);
      var a = r.actual, nuevos = r.nuevos || [], hay = nuevos.length || r.pendientes || 0;
      var de = r.remoto || a.rama;
      if (r.corriendo) { esperar(a.commit); return; }
      var u = r.ultima;
      if (u && u.terminada && !u.ok) hj.cuerpo.appendChild(aviso('error', 'La última actualización falló', '(' + App.hace(u.terminada) + ').', salida(u.salida)));
      if (r.cambiosLocales) hj.cuerpo.appendChild(aviso('aviso', r.docker ? 'Hay cambios sin guardar en el repo de la compu donde corre Docker.' : 'Hay cambios sin guardar en el repo de esta máquina.', 'Hay que guardarlos o descartarlos ahí antes de actualizar.'));
      if (r.error) hj.cuerpo.appendChild(aviso('error', 'No pude buscar cambios.', String(r.error).replace(/^No pude buscar cambios:\s*/, '')));
      var version = 'Oficina ' + a.version;
      if (!hay) {
        App.add(hj.cuerpo, h('div.aj-grupo',
          App.caja([App.fila({ marca: 'recargar', tono: r.error ? null : 'ok', titulo: version, sub: r.error ? a.rama + (a.fecha ? ' · ' + App.hace(a.fecha) : '') : 'Estás al día' }),
            filaNovedades()]),
          h('div.ayuda', r.error ? 'No se pudo comparar con ' + de + '. ' : 'Es lo último de ' + de + (a.fecha ? ' (' + App.hace(a.fecha) + '). ' : '. ')),
          pie(r)));
        return;
      }
      var filas = nuevos.slice(0, 30).map(function (c) { return App.fila({ titulo: c.titulo, sub: App.hace(c.fecha), cmp: true }); });
      if (nuevos.length > 30) filas.push(App.fila({ titulo: 'y ' + (nuevos.length - 30) + ' más', cmp: true }));
      var n = nuevos.length;
      var boton = h('button.btn.primario.chico', { type: 'button', disabled: !!r.cambiosLocales, onclick: function () { actualizar(r); } }, 'Actualizar ahora');
      App.add(hj.cuerpo, h('div.aj-grupo',
        App.caja([App.fila({ marca: 'recargar', tono: 'info', titulo: n ? (n === 1 ? '1 cambio nuevo' : n + ' cambios nuevos') : 'Hay cambios nuevos',
          sub: 'Tenés ' + version + ' · ' + de, principal: boton })].concat(filas)),
        err,
        h('div.ayuda', r.docker ? 'La compu donde corre Docker trae los cambios, prepara la imagen y vuelve a crear las oficinas que tiene (esta y las de los demás): tarda unos minutos, se cortan unos segundos y la página se recarga sola.' : (r.reinicia === false ? 'Son cambios de la interfaz: se aplican al instante, sin reiniciar el servidor ni cortar a nadie, y la página se recarga sola.' : 'Trae los cambios, recompila y reinicia el servidor: tarda un par de minutos y la página se recarga sola.') + ' La app de escritorio no se actualiza por acá: se actualiza sola con cada release.'),
        pie(r)));
    }
    /* «Lo último que llegó»: abre Novedades (novedades.js), con el número de lo que no viste */
    function filaNovedades() {
      if (!App.Novedades || !App.Novedades.hay()) return null;
      var n = App.Novedades.sinVer();
      return App.fila({ marca: 'chinche', titulo: 'Lo último que llegó', sub: n ? App.plural(n, 'cambio sin ver', 'cambios sin ver') : 'Lo que entró en cada actualización',
        estado: n ? h('span.insignia.info', App.plural(n, 'nuevo', 'nuevos')) : null, flecha: true, alTocar: function () { App.Novedades.abrir(); } });
    }
    function actualizar(r) {
      var n = r.procesosVivos || 0;
      if (r.reinicia === false) { err.textContent = ''; api().post('/api/actualizacion').then(function () { esperar(r.actual.commit, (r.nuevos || []).length || r.pendientes || 0, true); }).catch(function (e) { err.textContent = e.message; }); return; }
      App.confirmar('Actualizar y reiniciar', (n ? 'Hay ' + (n === 1 ? 'un agente trabajando' : n + ' agentes trabajando') + ': se cortan al reiniciar. ' : '') +
        (r.docker ? 'Se actualizan todas las oficinas de esa compu (también las de los demás) y la página se recarga sola cuando vuelve (tarda unos minutos).' : 'El servidor se reinicia y la página se recarga sola cuando vuelve (tarda un par de minutos).'), 'Actualizar').then(function (si) {
        if (!si) return;
        err.textContent = '';
        api().post('/api/actualizacion').then(function () { esperar(r.actual.commit, (r.nuevos || []).length || r.pendientes || 0, true); }).catch(function (e) { err.textContent = e.message; });
      });
    }
    /* la espera la lleva la oficina en obra (obra.js): pregunta cada 2 s, muestra la etapa y recarga cuando vuelve el
       servidor con otro commit. Acá solo queda dicho, por si se vuelve a abrir Ajustes a la mitad. */
    function esperar(antes, n, cerrar) {
      App.vaciar(hj.cuerpo);
      hj.cuerpo.appendChild(aviso('info', 'Se está actualizando.', 'El cartel de obra en la oficina dice por dónde va. La página se recarga sola cuando termina.'));
      if (App.Obra) App.Obra.vigilar(antes, n);
      if (cerrar && App.Obra) App.Ajustes.cerrar();
    }
    cargar();
  }

  /* Sección «Fecha y hora» (toda la app, PUT /api/preferencias {formato_hora}): cómo se ven las horas en toda la
     interfaz, en la compu y en el celular (App.hora y App.campoHora, base.js). Se guarda al elegir. */
  function fechaHora(crear) {
    var hj = crear({ titulo: 'Fecha y hora' });
    var err = h('div.error-txt');
    var ejemplo = h('span');
    function pintarEjemplo() {
      ejemplo.textContent = 'Así se ven: ' + ['09:00', '13:30', '20:30'].map(function (x) { return App.hora(x); }).join(' · ');
      // la nota de la fila en la lista de secciones («24 h» / «12 h»)
      document.querySelectorAll('.aj-item[data-id="hora"] small').forEach(function (n) { n.textContent = App.formatoHora() === '12' ? '12 h' : '24 h'; });
    }
    /* dos opciones: un interruptor, como «Hora de 24 horas» en el celular */
    function poner(v, silencioso) {
      var antes = App.formatoHora();
      err.textContent = '';
      App.ponerFormatoHora(v); pintarEjemplo(); sel.poner(v === '24');
      App.guardando(function () {
        return api().put('/api/preferencias', { formato_hora: v }).then(function () {
          App.ponerFormatoHora(v); pintarEjemplo(); sel.poner(v === '24');
          if (!silencioso) App.guardado(v === '12' ? 'Las horas se ven en 12 horas.' : 'Las horas se ven en 24 horas.', function () { poner(antes, true); });
        });
      }, { alFallar: function () { App.ponerFormatoHora(antes); pintarEjemplo(); sel.poner(antes === '24'); } });
    }
    var sel = App.interruptor(App.formatoHora() !== '12', function (si) { poner(si ? '24' : '12'); }, 'Hora de 24 horas');
    pintarEjemplo();
    App.add(hj.cuerpo, grupo(null, [App.ajuste('Hora de 24 horas', ejemplo, sel)], 'Vale en la compu y en el celular.'), err);
    zonaHoraria(hj.cuerpo);
  }

  /* «Zona horaria» (PUT /api/preferencias {zona_horaria}): en qué hora vive la oficina. Con «Automática» usa la de la compu
     o el contenedor donde corre, que en Docker suele ser UTC: entonces las horas que leen los agentes (las de los mensajes,
     «ahora es…») salen corridas. Si la de este dispositivo es distinta, se ofrece usarla con un toque. */
  function zonaHoraria(cuerpo) {
    var est = App.E.estado || {};
    var err = h('div.error-txt');
    var aca = '';
    try { aca = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* sin Intl */ }
    var zonas = [];
    try { zonas = Intl.supportedValuesOf('timeZone'); } catch (e) { zonas = aca ? [aca] : []; }
    var elegida = est.zona_horaria || null, actual = est.zona_actual || '';
    if (elegida && zonas.indexOf(elegida) < 0) zonas.unshift(elegida);
    var nombre = function (z) { return String(z).replace(/_/g, ' ').replace(/\//g, ' / '); };
    var selZ = h('select.campo', { 'aria-label': 'Zona horaria', onchange: function () { poner(selZ.value || null); } });
    var ayuda = h('span');
    var sugerencia = h('div');
    function pintar() {
      selZ.textContent = '';
      selZ.appendChild(h('option', { value: '' }, 'Automática' + (!elegida && actual ? ' (' + nombre(actual) + ')' : '')));
      zonas.forEach(function (z) { selZ.appendChild(h('option', { value: z, selected: z === elegida }, nombre(z))); });
      selZ.value = elegida || '';
      ayuda.textContent = actual ? 'La oficina está en hora de ' + nombre(actual) + '.' : '';
      sugerencia.textContent = '';
      if (aca && actual && aca !== actual) {
        App.add(sugerencia, h('div.ayuda', 'Este dispositivo está en ' + nombre(aca) + ' y la oficina no: las horas de los mensajes pueden salir corridas.'),
          h('button.btn.chico', { type: 'button', onclick: function () { poner(aca); } }, 'Usar ' + nombre(aca)));
      }
    }
    function poner(z) {
      var antes = elegida;
      err.textContent = '';
      App.guardando(function () {
        return api().put('/api/preferencias', { zona_horaria: z }).then(function (r) {
          elegida = r.zona_horaria || null; actual = r.zona_actual || actual;
          if (App.E.estado) { App.E.estado.zona_horaria = elegida; App.E.estado.zona_actual = actual; }
          pintar();
          App.guardado(elegida ? 'La oficina está en hora de ' + nombre(elegida) + '.' : 'La oficina usa la zona de la compu donde corre.', function () { poner(antes); });
        });
      }, { alFallar: function () { pintar(); } });
    }
    pintar();
    App.add(cuerpo, grupo(null, [App.ajuste('Zona horaria', ayuda, selZ)],
      'Con ella se escriben las horas de los mensajes, los avisos y las tareas.'), sugerencia, err);
  }

  function permisos(crear) {
    if (App.Permisos.pintarModo) { App.Permisos.pintarModo(crear); return; }
    var hj = crear({ titulo: 'Permisos de los agentes' });
    App.add(hj.cuerpo, grupo(null, [App.ajuste('Modo actual', modoPermisos() || 'Sin elegir',
      h('button.btn.chico', { type: 'button', onclick: function () { App.Permisos.abrirModo(function () { hj.cerrar(); }); } }, 'Cambiar'))],
      'Los agentes corren comandos y escriben archivos en tu compu: elegí cuánto querés que te pregunten.'));
  }

  /* Ajustes. En la compu, como Ajustes del Sistema: la lista a la izquierda y la sección a la derecha. En el celular, como
     Ajustes de iOS: la lista ocupa la hoja y cada sección es una pantalla de adentro (hj.empujar) con «‹ Ajustes» y su
     título en la barra de la hoja, anotada en el historial (el Atrás del sistema vuelve a la lista). */
  function abrir(id) {
    if (!App.E.oficina) return;
    /* una sección de adentro (Reglas, Permisos, Actualizar…) o una que se juntó con otra (Fecha y hora, Avisos…): se abre
       la que la tiene y, si es de adentro, se entra */
    var hid = null;
    if (id && PADRE[id]) { if (SUB[id]) hid = id; id = PADRE[id]; }
    /* compu o celular: se decide con App.angosto() al abrir; si el ancho cruza el corte con Ajustes abierto, se vuelve a
       abrir en la misma sección con la forma nueva (abajo, `alCambiarAncho`) */
    var angosto = App.angosto();
    var actual = null, idActual = null, hijoActual = null;
    var quitarAviso = null;
    var hj = App.hoja({ titulo: 'Ajustes', ancho: 860, alto: '620px', sinPie: true, alCerrar: function () {
      soltar(); if (quitarAviso) quitarAviso(); window.removeEventListener('resize', alCambiarAncho); if (hojaAjustes === hj) hojaAjustes = null; } });
    hojaAjustes = hj;
    hj.el.classList.add('hoja-ajustes');
    var nav = h('nav.aj-nav');
    var tit = h('h3.aj-tit'), cuerpo = h('div.aj-cuerpo'), pie = h('div.aj-pie');
    /* en la compu, una sección de adentro se dibuja en la misma columna con «‹ Agentes» arriba del título */
    var volver = h('button.aj-volver.oculto', { type: 'button', onclick: function () { ir(idActual); } });
    var sec = h('section.aj-sec', h('div.aj-cab', volver, tit), cuerpo, pie);
    var caja = h('div.aj', nav, sec);
    hj.cuerpo.appendChild(caja);
    function alCambiarAncho() {
      if (App.angosto() === angosto || hojaAjustes !== hj) return;
      var volverA = angosto && !idActual ? null : (hijoActual || idActual);
      /* al cerrar, la hoja saca su entrada del historial (un Atrás): se vuelve a abrir cuando eso ya pasó, si no el Atrás
         cerraría la nueva */
      var hecho = false;
      var reabrir = function () {
        if (hecho) return; hecho = true;
        window.removeEventListener('popstate', reabrir);
        setTimeout(function () { abrir(volverA); }, 0);
      };
      window.addEventListener('popstate', reabrir);
      setTimeout(reabrir, 600);
      hj.cerrar();
    }
    window.addEventListener('resize', alCambiarAncho);

    var visibles = SECCIONES.filter(function (s) { return !s.visible || s.visible(); });
    function grupoNav(g, titulo) {
      var ss = visibles.filter(function (s) { return s.grupo === g; });
      if (!ss.length) return;
      nav.appendChild(h('div.aj-grupo-nav', titulo));
      ss.forEach(function (s) {
        var nota = s.nota ? s.nota() : '';
        nav.appendChild(h('button.aj-item', { 'data-id': s.id, title: s.texto, onclick: function () { ir(s.id); } },
          h('span.aj-ico', { style: { background: COLORES[s.id] || '#8e8e93' } }, App.icono(s.icono)), h('span', s.texto),
          s.nota ? h('small' + (s.insignia ? '.aj-insignia' : ''), nota) : null, h('span.aj-flecha', App.icono('flecha'))));
      });
    }
    grupoNav('oficina', App.E.oficina.nombre);
    grupoNav('app', 'Toda la app');
    if (App.nativo.hay) App.add(nav, h('div.aj-espacio'), h('button.aj-item.aj-tenue', { title: 'Acerca de', onclick: App.nativo.acerca }, h('span.aj-ico.neutro', App.icono('chispa')), h('span', 'Acerca de')));

    function soltar() { if (actual && actual.alCerrar) actual.alCerrar(); actual = null; }
    /* las notas de la lista (p. ej. el modo de permisos) pueden haber cambiado desde otra hoja */
    function notas(sel) {
      nav.querySelectorAll('.aj-item[data-id]').forEach(function (b) {
        if (sel !== undefined) b.classList.toggle('sel', b.getAttribute('data-id') === sel);
        var x = visibles.filter(function (y) { return y.id === b.getAttribute('data-id'); })[0], small = b.querySelector('small');
        if (x && x.nota && small) small.textContent = x.nota();
      });
    }
    /* La sección se dibuja igual en la compu y en el celular: el título arriba (en la compu, en la columna de la derecha;
       en el celular, en la barra de la pantalla de adentro) y todo lo demás en el cuerpo, que es una columna de bloques
       (.aj-cuerpo). `cerrar` vuelve a dibujar la sección (compu) o vuelve a la lista (celular); `empujar` abre una pantalla
       más (Historial, un número de WhatsApp…): en la compu, una hoja encima; en el celular, una pantalla de adentro. */
    function crear(op) {
      soltar();
      App.vaciar(cuerpo); App.vaciar(pie); cuerpo.scrollTop = 0;
      tit.textContent = op.titulo || '';
      var obj = { enVentana: true, el: sec, cuerpo: cuerpo, pie: pie, alCerrar: op.alCerrar,
        titulo: function (t) { tit.textContent = t; },
        cerrar: function () { if (actual === obj) ir(idActual, hijoActual); },
        empujar: function (o) { return App.hoja(o); },
        entrar: function (k) { ir(idActual, k); } };
      actual = obj;
      return obj;
    }
    /* `fijo`: el título es el de la fila que se tocó (en una sección de adentro, «Permisos» y no «Permisos de los agentes») */
    function crearEn(p, s, fijo) {
      return function (op) {
        soltar();
        p.titulo(fijo ? s.texto : op.titulo || s.texto);
        App.vaciar(p.cuerpo); App.vaciar(p.pie); p.cuerpo.scrollTop = 0;
        var obj = { enVentana: true, el: p.el, cuerpo: p.cuerpo, pie: p.pie, alCerrar: op.alCerrar, titulo: p.titulo, cerrar: p.cerrar, empujar: p.empujar,
          entrar: function (k) { entrarEn(p, s, k); } };
        actual = obj;
        return obj;
      };
    }
    /* en el celular, una sección de adentro es una pantalla más (con «‹ Agentes»); al volver, la de afuera se dibuja de
       nuevo para que sus notas (p. ej. el modo de permisos) muestren lo que se cambió */
    function entrarEn(p, s, k) {
      var x = SUB[k];
      hijoActual = k;
      var p2 = hj.empujar({ titulo: x.texto, claseCuerpo: 'aj-cuerpo', alCerrar: function () {
        soltar(); hijoActual = null;
        setTimeout(function () { if (idActual === s.id && !hijoActual) s.pintar(crearEn(p, s)); }, 0);
      } });
      x.pintar(crearEn(p2, x, true));
    }
    function deAdentro(s, k) { return !!(k && PADRE[k] === s.id && SUB[k] && subVisible(k)); }
    function ir(sid, hid) {
      var s = visibles.filter(function (x) { return x.id === sid; })[0] || visibles[0];
      idActual = s.id; hijoActual = null;
      if (angosto) {
        notas();
        var p = hj.empujar({ titulo: s.texto, claseCuerpo: 'aj-cuerpo', alCerrar: function () { soltar(); notas(); idActual = null; hijoActual = null; } });
        s.pintar(crearEn(p, s));
        if (deAdentro(s, hid)) entrarEn(p, s, hid);
        return;
      }
      notas(s.id);
      if (deAdentro(s, hid)) {
        hijoActual = hid;
        App.add(App.vaciar(volver), App.icono('atras'), s.texto);
        volver.classList.remove('oculto');
        SUB[hid].pintar(function (op) { var o = crear(op); tit.textContent = SUB[hid].texto; return o; });
      } else {
        volver.classList.add('oculto');
        s.pintar(crear);
      }
      pie.classList.toggle('oculto', !pie.children.length);
    }
    /* el número de «Actualizar»: se busca de nuevo al abrir Ajustes y la fila se actualiza cuando llega */
    quitarAviso = App.Actualizacion.alCambiar(function () { notas(); });
    if (App.Actualizacion.activo()) App.Actualizacion.consultar().catch(function () {});
    /* en el celular se arranca por la lista; con una sección pedida, se entra (y «‹ Ajustes» vuelve a la lista) */
    if (!angosto) ir(id || 'general', hid);
    else if (id) ir(id, hid);
  }

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === ',' && App.E.oficina && !(App.hojaAbierta && App.hojaAbierta())) { e.preventDefault(); abrir(); }
  });

  return { reglas: reglas, conectores: conectores, selector: selector, opcionesNombres: opcionesNombres, nuevosConectores: nuevosConectores, delTipo: delTipo, nombreServidor: nombreServidor, recordarTitulos: recordarTitulos, abrir: abrir, atajo: atajo, cerrar: function () { if (hojaAjustes) hojaAjustes.cerrar(); },
    /* el molde de las secciones (lo usan whatsapp.js, instagram.js, secretos.js, secretaria.js, celular.js y push.js) */
    bloques: bloques, grupo: grupo, lista: lista, conexion: conexion, estadoConexion: estadoConexion, boton: boton, desplegable: desplegable, pieListo: pieListo };
})();
