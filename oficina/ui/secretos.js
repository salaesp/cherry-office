/* Ajustes › Secretos (bocetos/secretos/flujo-token.html): valores que se pegan una sola vez (un token, un email y una
   clave, lo que pida cada app) y que los agentes usan sin verlos, en llamadas a una API o como variables de un comando.
   Cada secreto tiene los campos que quieras. La lista muestra sus campos, para qué hosts es, si sirve en comandos, quién
   lo usa, el último uso y el vencimiento; nunca un valor (la API no lo devuelve). Qué agente puede usar cada uno se elige en su ficha › Permisos («Usar <nombre>»), con
   App.Secretos.seccionAgente. API: GET/POST /api/secretos, PUT/DELETE /api/secretos/:nombre, POST /api/secretos/probar,
   POST /api/secretos/:nombre/probar, GET /api/secretos/:nombre/usos, DELETE /api/secretos/:nombre/siempre. */
window.App = window.App || {};
App.Secretos = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var cache = null;   // la última lista (para la ficha del agente)

  function cargar() { return api().get('/api/secretos').then(function (r) { cache = r; return r; }); }

  /* los servicios conocidos vienen del backend (GET /api/secretos: campos, hosts y encabezados de cada uno) */
  function servicios() { return (cache && cache.servicios) || [{ id: 'otro', titulo: 'Otro', sub: 'los campos que quieras', campos: [], hosts: [], encabezados: [] }]; }
  var reCampo = /^[a-z0-9_]{1,30}$/;

  /* Editor de campos: una fila por campo con su valor (contraseña). `inicial`: [{nombre, fijo?, guardado?}]; los fijos (los
     de un servicio conocido) no se renombran ni se sacan; los guardados dejan el valor vacío = sin cambios.
     .valores() → {nombre: valor | null (sacar)} o lanza Error con lo que falta. */
  function editorCampos(inicial, op) {
    op = op || {};
    var filas = [];
    var caja = h('div.secreto-campos');
    var mas = h('button.btn.chico.fantasma', { type: 'button', onclick: function () { agregar({ nombre: '' }); var f = filas[filas.length - 1]; if (f) f.nombre.focus(); } }, App.icono('mas'), 'Agregar campo');
    function agregar(c) {
      var nombre = h('input.campo', { value: c.nombre || '', placeholder: 'nombre (ej. clave)', maxlength: 30, spellcheck: 'false', autocomplete: 'off', disabled: !!(c.fijo || c.guardado) });
      var valor = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: c.guardado ? 'sin cambios' : 'Pegá el valor' });
      var f = { c: c, nombre: nombre, valor: valor, sacado: false };
      var quitar = c.fijo ? h('span.secreto-fijo', { title: 'Lo usa el servicio' }, App.icono('candado')) : h('button.btn.icono.fantasma.chico', { type: 'button', title: 'Sacar este campo', onclick: function () {
        if (c.guardado) { f.sacado = !f.sacado; fila.classList.toggle('sacado', f.sacado); valor.disabled = f.sacado; }
        else { filas.splice(filas.indexOf(f), 1); fila.remove(); }
      } }, App.icono('cerrar'));
      var fila = h('div.secreto-campo', nombre, valor, quitar);
      filas.push(f);
      caja.insertBefore(fila, mas);
      return f;
    }
    caja.appendChild(mas);
    inicial.forEach(agregar);
    if (!inicial.length) agregar({ nombre: '' });
    caja.valores = function () {
      var out = {}, vistos = {};
      filas.forEach(function (f) {
        var n = f.nombre.value.trim().toLowerCase(), v = f.valor.value;
        if (f.c.guardado) { if (f.sacado) out[n] = null; else if (v.trim()) out[n] = v; vistos[n] = true; return; }
        if (!n && !v.trim()) return;
        if (!reCampo.test(n)) throw new Error('El campo «' + (n || '(sin nombre)') + '» va en minúsculas, con letras, números o «_».');
        if (vistos[n]) throw new Error('El campo «' + n + '» está repetido.');
        if (!v.trim()) throw new Error('Falta el valor de «' + n + '».');
        vistos[n] = true; out[n] = v;
      });
      return out;
    };
    caja.nombres = function () { return filas.filter(function (f) { return !f.sacado; }).map(function (f) { return f.nombre.value.trim().toLowerCase(); }).filter(Boolean); };
    caja.vaciar = function () { filas.forEach(function (f) { f.valor.value = ''; }); };
    return caja;
  }

  /* Editor de encabezados automáticos: [{cabecera, valor}] con {{campo}} en el valor. .valor() → la lista. */
  function editorEncabezados(inicial) {
    var filas = [];
    var caja = h('div.secreto-campos');
    var mas = h('button.btn.chico.fantasma', { type: 'button', onclick: function () { agregar({}); } }, App.icono('mas'), 'Agregar encabezado');
    function agregar(e) {
      var cab = h('input.campo', { value: e.cabecera || '', placeholder: 'Authorization', spellcheck: 'false', autocomplete: 'off' });
      var val = h('input.campo', { value: e.valor || '', placeholder: 'Bearer {{token}}', spellcheck: 'false', autocomplete: 'off' });
      var f = { cab: cab, val: val };
      var fila = h('div.secreto-campo', cab, val, h('button.btn.icono.fantasma.chico', { type: 'button', title: 'Sacar', onclick: function () { filas.splice(filas.indexOf(f), 1); fila.remove(); } }, App.icono('cerrar')));
      filas.push(f);
      caja.insertBefore(fila, mas);
    }
    caja.appendChild(mas);
    (inicial || []).forEach(agregar);
    caja.valor = function () { return filas.map(function (f) { return { cabecera: f.cab.value.trim(), valor: f.val.value.trim() }; }).filter(function (e) { return e.cabecera || e.valor; }); };
    return caja;
  }

  function avisoComandos() {
    return h('div.ayuda', 'Un agente lo puede usar como variable de entorno de un comando (wrangler, un script). La oficina saca los valores de la salida, pero un agente que quisiera podría filtrarlos igual (por ejemplo en base64): cada comando te pide permiso.');
  }
  function textoUso(s) {
    var p = [];
    if (s.hosts && s.hosts.length) p.push('llamadas a ' + s.hosts.join(', '));
    if (s.comandos) p.push('comandos');
    return p.join(' y ');
  }

  function fechaCorta(iso) {
    var p = String(iso || '').split('-');
    if (p.length !== 3) return iso || '';
    var meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return Number(p[2]) + ' ' + meses[Number(p[1]) - 1] + ' ' + p[0];
  }

  /* ---------------- la sección de Ajustes ---------------- */
  function pintar(crear) {
    var vivo = true, datos = null, modo = { tipo: 'lista' };
    var hj = crear({ titulo: 'Secretos', ancho: 720, alCerrar: function () { vivo = false; } });
    var cont = h('div'), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    if (!hj.enVentana) App.add(hj.pie, App.boton.listo(hj));
    App.add(cont, App.cargando('Trayendo los secretos…'));

    function recargar(r) {
      if (r && r.secretos) { cache = r; datos = r; dibujar(); return Promise.resolve(); }
      return cargar().then(function (x) { if (!vivo) return; datos = x; err.textContent = ''; dibujar(); }).catch(function (e) { if (vivo) err.textContent = e.message; });
    }
    recargar();

    function dibujar() {
      App.vaciar(cont);
      var agregar = h('button.btn.primario.chico', { onclick: function () { abrirAgregar(); } }, App.icono('mas'), 'Agregar secreto');
      App.add(cont, h('div.ayuda', { style: { marginTop: 0, marginBottom: '12px' } },
        'Lo que pegás acá (un token, un usuario y una clave…) queda guardado en tu compu. Los agentes que elijas lo usan en llamadas a una API o en comandos, pero no ven los valores: la oficina los pone. Lo que cambia algo te pide permiso.'));
      if (!datos.cifrado) {
        App.add(cont, h('div.modo-aviso', h('b', 'Sin llavero del sistema.'), ' Los secretos se guardan sin cifrar en la carpeta de datos de la app (que los agentes no pueden leer). En la app de escritorio se cifran con el llavero.'));
      }
      if (!datos.secretos.length) {
        App.add(cont, App.vacio('llave', 'Todavía no hay secretos', 'Agregá uno (por ejemplo, el token o el email y la clave de Cloudflare) y después elegí en la ficha de cada agente quién lo puede usar.', [agregar]));
        return;
      }
      App.add(cont, App.seccion('Guardados', datos.secretos.map(filaSecreto), { cuenta: String(datos.secretos.length), accion: agregar }));
    }

    function insignias(s) {
      var out = [];
      if (!s.legible) out.push(h('span.insignia.error', 'No se puede leer'));
      else if (s.estado === 'invalido') out.push(h('span.insignia.error', '● No válido'));
      else if (s.estado === 'valido') out.push(h('span.insignia.ok', '● Válido'));
      if (s.vence) {
        var d = s.diasParaVencer;
        out.push(h('span.insignia' + (d < 0 ? '.error' : d <= 7 ? '.aviso' : ''), { title: 'Vence el ' + fechaCorta(s.vence) },
          d < 0 ? 'Vencido' : d === 0 ? 'Vence hoy' : d === 1 ? 'Vence mañana' : 'Vence en ' + d + ' días'));
      }
      return out;
    }

    function filaSecreto(s) {
      var abierto = modo.nombre === s.nombre ? modo.tipo : null;
      var datosFila = [
        ['Campos', h('div.chips', s.campos.map(function (c) { return h('span.chip', h('code', c)); }))],
        ['Se usa en', textoUso(s) || h('span.tenue', 'nada')],
        ['Lo usan', s.agentes && s.agentes.length ? s.agentes.map(function (a) { return a.nombre; }).join(', ') : h('span.tenue', 'nadie todavía (se elige en la ficha de cada agente)')],
        ['Último uso', s.ultimoUso ? App.hace(s.ultimoUso.ts) + ' · ' + s.ultimoUso.nombre + ' · ' + s.ultimoUso.metodo + ' ' + s.ultimoUso.ruta + (s.ultimoUso.estado !== null ? ' · ' + s.ultimoUso.estado : '') : h('span.tenue', 'nunca')],
        ['Guardado', App.hace(s.actualizado)]];
      if (s.encabezados && s.encabezados.length) datosFila.splice(2, 0, ['Encabezados', h('div', s.encabezados.map(function (e) { return h('div', h('code', e.cabecera + ': ' + e.valor)); }))]);
      var siempre = (s.siempre || []).map(function (r) {
        return h('span.chip', { title: 'Permitido siempre: no te pregunta' }, r.nombre + ' · ' + r.regla,
          h('button.x', { type: 'button', title: 'Quitar', onclick: function () {
            api().del('/api/secretos/' + encodeURIComponent(s.nombre) + '/siempre', { agente: r.agente, regla: r.regla }).then(function (x) {
              App.guardado(r.nombre + ' te va a volver a preguntar.'); recargar(x);
            }).catch(App.fallo);
          } }, '×'));
      });
      if (siempre.length) datosFila.push(['Permitido siempre', h('div.chips', siempre)]);

      var botones = [
        h('button.btn.chico', { onclick: function () { modo = abierto === 'usos' ? { tipo: 'lista' } : { tipo: 'usos', nombre: s.nombre }; dibujar(); } }, 'Usos'),
        s.prueba ? h('button.btn.chico', { onclick: function (ev) { probarGuardado(s, ev.currentTarget); } }, 'Probar') : null,
        h('button.btn.chico', { onclick: function () { modo = abierto === 'editar' ? { tipo: 'lista' } : { tipo: 'editar', nombre: s.nombre }; dibujar(); } }, 'Editar'),
        h('button.btn.chico.peligro', { onclick: function () { borrar(s); } }, 'Borrar')];

      var extra = abierto === 'usos' ? vistaUsos(s) : abierto === 'editar' ? vistaEditar(s) : null;
      return h('div.secreto-fila',
        h('div.secreto-cab', h('span.secreto-llave', App.icono('llave')), h('b', s.nombre), insignias(s)),
        App.grupoForm(datosFila),
        h('div.secreto-acc', botones),
        extra);
    }

    function probarGuardado(s, boton) {
      boton.disabled = true;
      api().post('/api/secretos/' + encodeURIComponent(s.nombre) + '/probar').then(function (r) {
        App.aviso(r.mensaje, !r.ok);
        recargar(r);
      }).catch(App.fallo).then(function () { boton.disabled = false; });
    }

    function borrar(s) {
      var quienes = (s.agentes || []).map(function (a) { return a.nombre; });
      App.confirmar('¿Borrar «' + s.nombre + '»?',
        'Se borra de tu compu' + (quienes.length ? ' y ' + quienes.join(', ') + (quienes.length === 1 ? ' deja' : ' dejan') + ' de poder usarlo' : '') + '. Si es un token o una clave que no vas a usar más, revocalo también donde lo creaste.',
        'Borrar', true).then(function (si) {
        if (!si) return;
        api().del('/api/secretos/' + encodeURIComponent(s.nombre)).then(function (r) {
          App.aviso('Borrado «' + s.nombre + '».'); modo = { tipo: 'lista' }; recargar(r);
          if (App.E && App.E.oficina) cargarOficina();
        }).catch(App.fallo);
      });
    }

    function vistaUsos(s) {
      var caja = h('div.secreto-extra', App.cargando('Trayendo los usos…'));
      api().get('/api/secretos/' + encodeURIComponent(s.nombre) + '/usos').then(function (r) {
        App.vaciar(caja);
        if (!r.usos.length) { caja.appendChild(h('div.ayuda', 'Todavía no se usó en esta oficina.')); return; }
        App.add(caja, h('div.secreto-usos', r.usos.slice(0, 50).map(function (u) {
          return h('div.secreto-uso', h('span.tenue', App.hace(u.ts)), h('span', u.nombre), h('code', u.metodo + ' ' + u.ruta),
            h('span.insignia' + (u.estado === null ? '.error' : u.estado < 300 ? '.ok' : u.estado < 500 ? '.aviso' : '.error'), u.estado === null ? 'sin respuesta' : String(u.estado)));
        })), h('div.ayuda', 'Solo método y ruta (o el programa, en un comando) y el resultado: nunca los cuerpos, la salida ni los valores.'));
      }).catch(function (e) { App.vaciar(caja).appendChild(h('div.error-txt', e.message)); });
      return caja;
    }

    /* editar: cambiar valores (vacío = sin cambios), agregar o sacar campos y, en «Otro», hosts, encabezados y prueba */
    function vistaEditar(s) {
      var conocido = servicios().filter(function (x) { return x.id === s.servicio && x.id !== 'otro'; })[0];
      var campos = editorCampos(s.campos.map(function (c) { return { nombre: c, guardado: true, fijo: !!(conocido && conocido.campos.indexOf(c) >= 0) }; }));
      var otro = s.servicio === 'otro';
      var hosts = h('input.campo', { value: (s.hosts || []).join(', '), placeholder: 'api.ejemplo.com (vacío = solo comandos)', spellcheck: 'false', autocomplete: 'off' });
      var encab = editorEncabezados(s.encabezados);
      var prueba = h('input.campo', { value: s.prueba || '', placeholder: '/v1/me (opcional, solo lectura)', spellcheck: 'false', autocomplete: 'off' });
      var comandos = h('input', { type: 'checkbox', checked: !!s.comandos });
      var vence = h('input.campo', { type: 'date', value: s.vence || '', style: { width: 'auto' } });
      var e2 = h('div.error-txt');
      var guardar = h('button.btn.primario.chico', { onclick: function () {
        var cuerpo;
        try { cuerpo = { campos: campos.valores(), vence: vence.value || null, comandos: comandos.checked }; } catch (ex) { e2.textContent = ex.message; return; }
        if (otro) { cuerpo.hosts = hosts.value; cuerpo.encabezados = encab.valor(); cuerpo.prueba = prueba.value.trim() || null; }
        var cambianValores = Object.keys(cuerpo.campos).some(function (k) { return cuerpo.campos[k] !== null; });
        guardar.disabled = true; e2.textContent = '';
        api().put('/api/secretos/' + encodeURIComponent(s.nombre), cuerpo).then(function (r) {
          campos.vaciar();
          App.aviso(cambianValores ? 'Cambiado «' + s.nombre + '». Los permisos siguen igual.' : 'Guardado.');
          modo = { tipo: 'lista' }; recargar(r);
        }).catch(function (e) { e2.textContent = e.message; guardar.disabled = false; });
      } }, 'Guardar');
      return h('div.secreto-extra',
        h('div.etiqueta-campo', 'Campos'), campos,
        h('div.ayuda', 'Dejá vacío lo que no cambia. Para cuando rotás un valor donde lo creaste.'),
        otro ? App.grupoForm([['Hosts', hosts], ['Ruta de prueba', prueba]], 'Adónde se pueden mandar sus valores en una llamada a la API.') : null,
        otro ? h('div', h('div.etiqueta-campo', 'Encabezados automáticos'), encab) : null,
        h('label.ajuste-check', comandos, h('span', 'También en comandos')), comandos.checked || otro ? avisoComandos() : null,
        App.grupoForm([['Vence', vence]]),
        e2,
        App.acciones([], [h('button.btn.chico', { onclick: function () { campos.vaciar(); modo = { tipo: 'lista' }; dibujar(); } }, 'Cancelar'), guardar]));
    }

    /* ---- agregar ----
       Una pantalla de adentro de Ajustes (en el celular, con «‹ Secretos» y Guardar en la barra, anotada en el historial);
       en la compu, una hoja encima. */
    function abrirAgregar() {
      var hp = App.empujar(hj, { titulo: 'Agregar secreto', ancho: 600 });
      var servicio = 'cloudflare';
      var nombre = h('input.campo', { value: 'cloudflare', maxlength: 40, spellcheck: 'false', autocomplete: 'off' });
      var nombreTocado = false;
      nombre.addEventListener('input', function () { nombreTocado = true; });
      var hosts = h('input.campo', { placeholder: 'api.ejemplo.com (vacío = solo comandos)', spellcheck: 'false', autocomplete: 'off' });
      var encab = editorEncabezados([]);
      var prueba = h('input.campo', { placeholder: '/v1/me (opcional, solo lectura)', spellcheck: 'false', autocomplete: 'off' });
      var comandos = h('input', { type: 'checkbox' });
      var vence = h('input.campo', { type: 'date', style: { width: 'auto' } });
      var e2 = h('div.error-txt'), resultado = h('div.ayuda');
      var zonaCampos = h('div'), campos = null;
      var otro = h('div', { style: { marginBottom: '14px' } },
        App.grupoForm([['Hosts', hosts], ['Ruta de prueba', prueba]], 'Los valores se mandan solo a esos hosts (separados por coma). Sin host, el secreto sirve solo en comandos.'),
        h('div.etiqueta-campo', 'Encabezados automáticos (opcional)'), encab,
        h('div.ayuda', 'Van solos cuando un agente nombra el secreto en una llamada. Usá {{campo}} donde va cada valor, por ejemplo Bearer {{token}}.'));
      var zonaAviso = h('div');
      comandos.addEventListener('change', function () { App.vaciar(zonaAviso); if (comandos.checked) zonaAviso.appendChild(avisoComandos()); });
      var elegir = App.elegir({ forma: 'lista', opciones: servicios().map(function (x) { return { valor: x.id, titulo: x.titulo, sub: x.sub + (x.hosts.length ? ' · ' + x.hosts.join(', ') : '') }; }),
        valor: servicio, etiqueta: 'Servicio', alCambiar: function (v) {
          servicio = v;
          if (!nombreTocado) nombre.value = v === 'otro' ? '' : v;
          pintarServicio();
        } });
      function pintarServicio() {
        var x = servicios().filter(function (y) { return y.id === servicio; })[0] || { campos: [] };
        otro.classList.toggle('oculto', servicio !== 'otro');
        App.vaciar(zonaCampos);
        campos = editorCampos(servicio === 'otro' ? [{ nombre: '' }] : x.campos.map(function (c) { return { nombre: c, fijo: true }; }));
        App.add(zonaCampos, h('div.etiqueta-campo', 'Campos'), campos,
          h('div.ayuda', servicio === 'otro' ? 'Los que pida la app: token, usuario, clave, account_id… Los agentes los nombran como {{nombre.campo}}.' : 'Podés sumar otros campos (por ejemplo account_id).'));
      }
      pintarServicio();
      function cuerpo() {
        var c = { servicio: servicio, campos: campos.valores(), comandos: comandos.checked };
        if (servicio === 'otro') { c.hosts = hosts.value; c.encabezados = encab.valor(); if (prueba.value.trim()) c.prueba = prueba.value; }
        return c;
      }
      var probar = h('button.btn', { onclick: function () {
        var c; try { c = cuerpo(); } catch (ex) { e2.textContent = ex.message; return; }
        e2.textContent = ''; resultado.textContent = 'Probando…'; resultado.className = 'ayuda'; probar.disabled = true;
        api().post('/api/secretos/probar', c).then(function (r) {
          resultado.textContent = r.mensaje; resultado.className = r.ok ? 'ayuda ok-txt' : 'error-txt';
        }).catch(function (e) { resultado.textContent = ''; e2.textContent = e.message; }).then(function () { probar.disabled = false; });
      } }, 'Probar');
      var guardar = h('button.btn.primario', { onclick: function () {
        var c; try { c = cuerpo(); } catch (ex) { e2.textContent = ex.message; return; }
        c.nombre = nombre.value; if (vence.value) c.vence = vence.value;
        e2.textContent = ''; guardar.disabled = true;
        api().post('/api/secretos', c).then(function (r) {
          campos.vaciar();
          App.aviso('Guardado «' + String(c.nombre).trim().toLowerCase() + '». Elegí en la ficha de cada agente quién lo puede usar.');
          hp.cerrar(); recargar(r);
        }).catch(function (e) { e2.textContent = e.message; guardar.disabled = false; });
      } }, 'Guardar');
      App.add(hp.cuerpo,
        h('div.etiqueta-campo', 'Servicio'), h('div', { style: { marginBottom: '14px' } }, elegir),
        App.grupoForm([['Nombre', nombre]], 'Como lo llaman los agentes y los permisos.'),
        h('div', { style: { margin: '14px 0' } }, zonaCampos),
        otro,
        h('label.ajuste-check', comandos, h('span', 'También en comandos (wrangler, scripts…)')), zonaAviso,
        App.grupoForm([['Vence', vence]], 'Opcional: la oficina te avisa unos días antes.'),
        h('div.modo-aviso', 'Los valores no se vuelven a mostrar: ni a vos, ni a los agentes. Pegalos solo acá, no en un chat ni en un archivo. Si creás un token para esto, dale los permisos mínimos (por ejemplo, en Cloudflare: DNS de una sola zona).'),
        resultado, e2);
      App.add(hp.pie, App.acciones([probar], [App.boton.cancelar(hp, 'Cancelar', function () { campos.vaciar(); hp.cerrar(); }), App.boton.principal(guardar)]));
      setTimeout(function () { try { var f = zonaCampos.querySelector('input:not([disabled])[type=password]'); if (f) f.focus({ preventScroll: true }); } catch (e) {} }, 0);
    }
  }

  /* al borrar uno, el backend le saca el permiso a los agentes: se trae la oficina de nuevo */
  function cargarOficina() { if (App.recargarOficina) App.recargarOficina().catch(function () {}); }

  /* ---------------- la ficha del agente › Permisos ----------------
     Un interruptor «Usar <nombre>» por secreto guardado (permiso «secreto:<nombre>»). Se guarda al tocarlo, con «Deshacer». */
  function seccionAgente(a) {
    var id = a.id;
    var cont = h('div');
    var el = App.seccion('Secretos', cont);
    function fila(s) {
      var permiso = 'secreto:' + s.nombre;
      var sw = App.interruptor(((App.agente(id) || a).permisos || []).indexOf(permiso) >= 0, function (si) {
        var ag = App.agente(id) || a, antes = (ag.permisos || []).slice();
        function poner(lista) { return api().patch('/api/agentes/' + encodeURIComponent(id), { permisos: lista }).then(function (r) { App.actualizar(r.oficina); }); }
        poner(antes.filter(function (x) { return x !== permiso; }).concat(si ? [permiso] : [])).then(function () {
          App.guardado(si ? a.nombre + ' puede usar ' + s.nombre + '.' : a.nombre + ' ya no usa ' + s.nombre + '.',
            function () { poner(antes).then(function () { sw.poner(antes.indexOf(permiso) >= 0); }).catch(App.fallo); });
        }).catch(function (e) { App.fallo(e); sw.poner(!si); });
      }, 'Usar ' + s.nombre);
      var uso = textoUso(s);
      var sub = (uso ? uso.charAt(0).toUpperCase() + uso.slice(1) + ', sin ver los valores.' : 'Sin ver los valores.') + ' Lo que cambia algo te pide permiso.';
      if (s.estado === 'invalido') sub = s.hosts && s.hosts.length ? 'La API lo rechazó: revisalo en Ajustes › Secretos.' : 'Ya no existe.';
      return App.renglon({ titulo: 'Usar ' + s.nombre, sub: sub, subError: s.estado === 'invalido', control: sw });
    }
    function dibujar(r) {
      App.vaciar(cont);
      var lista = (r && r.secretos) || [];
      /* un permiso de un secreto que ya no existe: se ve para poder sacarlo */
      var huerfanos = ((App.agente(id) || a).permisos || []).filter(function (p) { return p.indexOf('secreto:') === 0 && !lista.some(function (s) { return 'secreto:' + s.nombre === p; }); });
      if (!lista.length && !huerfanos.length) {
        cont.appendChild(App.renglon({ titulo: 'Todavía no hay secretos', sub: 'Tokens, usuarios y claves (Cloudflare, GitHub…) que el agente usa sin verlos',
          control: h('button.btn.chico', { onclick: function () { App.Ajustes.abrir('secretos'); } }, 'Agregar') }));
        return;
      }
      lista.forEach(function (s) { cont.appendChild(fila(s)); });
      huerfanos.forEach(function (p) { cont.appendChild(fila({ nombre: p.slice(8), hosts: [], estado: 'invalido' })); });
    }
    if (cache) dibujar(cache); else cont.appendChild(App.cargando(''));
    cargar().then(dibujar).catch(function () { if (!cache) App.vaciar(cont); });
    return el;
  }

  return { pintar: pintar, seccionAgente: seccionAgente, cargar: cargar };
})();
