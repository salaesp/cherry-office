/* Ajustes › Secretos (bocetos/secretos/flujo-token.html): tokens de API que se pegan una sola vez y que los agentes usan
   sin verlos. La lista muestra para qué host es cada uno, quién lo usa, el último uso y el vencimiento; nunca el valor (la
   API no lo devuelve). Qué agente puede usar cada uno se elige en su ficha › Permisos («Usar <nombre>»), con
   App.Secretos.seccionAgente. API: GET/POST /api/secretos, PUT/DELETE /api/secretos/:nombre, POST /api/secretos/probar,
   POST /api/secretos/:nombre/probar, GET /api/secretos/:nombre/usos, DELETE /api/secretos/:nombre/siempre. */
window.App = window.App || {};
App.Secretos = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var cache = null;   // la última lista (para la ficha del agente)

  function cargar() { return api().get('/api/secretos').then(function (r) { cache = r; return r; }); }

  var SERVICIOS = [
    { valor: 'cloudflare', titulo: 'Cloudflare', sub: 'api.cloudflare.com' },
    { valor: 'github', titulo: 'GitHub', sub: 'api.github.com' },
    { valor: 'otro', titulo: 'Otro', sub: 'cualquier API con token' }];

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
        'Un token que pegás acá queda guardado en tu compu. Los agentes que elijas lo usan para llamar a esa API, pero no lo ven nunca: la oficina lo pone en cada llamada. Lo que cambia algo te pide permiso.'));
      if (!datos.cifrado) {
        App.add(cont, h('div.modo-aviso', h('b', 'Sin llavero del sistema.'), ' Los secretos se guardan sin cifrar en la carpeta de datos de la app (que los agentes no pueden leer). En la app de escritorio se cifran con el llavero.'));
      }
      if (!datos.secretos.length) {
        App.add(cont, App.vacio('llave', 'Todavía no hay secretos', 'Agregá un token (por ejemplo, de Cloudflare) y después elegí en la ficha de cada agente quién lo puede usar.', [agregar]));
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
        ['Solo para', h('code', s.host)],
        ['Lo usan', s.agentes && s.agentes.length ? s.agentes.map(function (a) { return a.nombre; }).join(', ') : h('span.tenue', 'nadie todavía (se elige en la ficha de cada agente)')],
        ['Último uso', s.ultimoUso ? App.hace(s.ultimoUso.ts) + ' · ' + s.ultimoUso.nombre + ' · ' + s.ultimoUso.metodo + ' ' + s.ultimoUso.ruta + (s.ultimoUso.estado ? ' · ' + s.ultimoUso.estado : '') : h('span.tenue', 'nunca')],
        ['Guardado', App.hace(s.actualizado)]];
      if (s.servicio === 'otro') datosFila.splice(1, 0, ['Cómo va', h('code', s.cabecera + ': ' + (s.prefijo ? s.prefijo + ' ' : '') + '…')]);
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
        h('button.btn.chico', { onclick: function () { modo = abierto === 'reemplazar' ? { tipo: 'lista' } : { tipo: 'reemplazar', nombre: s.nombre }; dibujar(); } }, 'Reemplazar'),
        h('button.btn.chico.peligro', { onclick: function () { borrar(s); } }, 'Borrar')];

      var extra = abierto === 'usos' ? vistaUsos(s) : abierto === 'reemplazar' ? vistaReemplazar(s) : null;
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
        'Se borra de tu compu' + (quienes.length ? ' y ' + quienes.join(', ') + (quienes.length === 1 ? ' deja' : ' dejan') + ' de poder usarlo' : '') + '. El token sigue existiendo en ' + s.host + ': si no lo vas a usar más, revocalo ahí.',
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
        })), h('div.ayuda', 'Solo método, ruta y respuesta: nunca los cuerpos ni el token.'));
      }).catch(function (e) { App.vaciar(caja).appendChild(h('div.error-txt', e.message)); });
      return caja;
    }

    function vistaReemplazar(s) {
      var valor = h('input.campo', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Pegá el token nuevo' });
      var vence = h('input.campo', { type: 'date', value: s.vence || '', style: { width: 'auto' } });
      var e2 = h('div.error-txt');
      var guardar = h('button.btn.primario.chico', { onclick: function () {
        var cuerpo = { vence: vence.value || null };
        if (valor.value.trim()) cuerpo.valor = valor.value;
        guardar.disabled = true;
        api().put('/api/secretos/' + encodeURIComponent(s.nombre), cuerpo).then(function (r) {
          valor.value = '';
          App.aviso(cuerpo.valor ? 'Reemplazado «' + s.nombre + '». Los permisos siguen igual.' : 'Guardado.');
          modo = { tipo: 'lista' }; recargar(r);
        }).catch(function (e) { e2.textContent = e.message; guardar.disabled = false; });
      } }, 'Guardar');
      return h('div.secreto-extra',
        App.grupoForm([['Token nuevo', valor], ['Vence', vence]], 'Para cuando lo rotás en ' + s.host + '. Dejalo vacío para cambiar solo el vencimiento.'),
        e2,
        App.acciones([], [h('button.btn.chico', { onclick: function () { modo = { tipo: 'lista' }; dibujar(); } }, 'Cancelar'), guardar]));
    }

    /* ---- agregar ----
       Una pantalla de adentro de Ajustes (en el celular, con «‹ Secretos» y Guardar en la barra, anotada en el historial);
       en la compu, una hoja encima. */
    function abrirAgregar() {
      var hp = App.empujar(hj, { titulo: 'Agregar secreto', ancho: 560 });
      var servicio = 'cloudflare';
      var nombre = h('input.campo', { value: 'cloudflare', maxlength: 40, spellcheck: 'false', autocomplete: 'off' });
      var nombreTocado = false;
      nombre.addEventListener('input', function () { nombreTocado = true; });
      var host = h('input.campo', { placeholder: 'api.ejemplo.com', spellcheck: 'false', autocomplete: 'off' });
      var cabecera = h('input.campo', { value: 'Authorization', spellcheck: 'false', autocomplete: 'off' });
      var prefijo = h('input.campo', { value: 'Bearer', spellcheck: 'false', autocomplete: 'off' });
      var prueba = h('input.campo', { placeholder: '/v1/me (opcional, solo lectura)', spellcheck: 'false', autocomplete: 'off' });
      var valor = h('input.campo', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Pegalo acá', autofocus: true });
      var vence = h('input.campo', { type: 'date', style: { width: 'auto' } });
      var e2 = h('div.error-txt'), resultado = h('div.ayuda');
      var otro = h('div', { style: { marginBottom: '14px' } }, App.grupoForm([['Host', host], ['Encabezado', cabecera], ['Antes del token', prefijo], ['Ruta de prueba', prueba]],
        'El token se manda solo a ese host, en ese encabezado. «Antes del token» es la palabra que va adelante (Bearer, Token…); vacío si va solo.'));
      var elegir = App.elegir({ forma: 'lista', opciones: SERVICIOS, valor: servicio, etiqueta: 'Servicio', alCambiar: function (v) {
        servicio = v;
        if (!nombreTocado) nombre.value = v === 'otro' ? '' : v;
        pintarOtro();
      } });
      function pintarOtro() { otro.classList.toggle('oculto', servicio !== 'otro'); }
      pintarOtro();
      function cuerpo() {
        var c = { servicio: servicio, valor: valor.value };
        if (servicio === 'otro') { c.host = host.value; c.cabecera = cabecera.value; c.prefijo = prefijo.value; if (prueba.value.trim()) c.prueba = prueba.value; }
        return c;
      }
      var probar = h('button.btn', { onclick: function () {
        e2.textContent = ''; resultado.textContent = 'Probando…'; probar.disabled = true;
        api().post('/api/secretos/probar', cuerpo()).then(function (r) {
          resultado.textContent = r.mensaje; resultado.className = r.ok ? 'ayuda ok-txt' : 'error-txt';
        }).catch(function (e) { resultado.textContent = ''; e2.textContent = e.message; }).then(function () { probar.disabled = false; });
      } }, 'Probar');
      var guardar = h('button.btn.primario', { onclick: function () {
        var c = cuerpo(); c.nombre = nombre.value; if (vence.value) c.vence = vence.value;
        e2.textContent = ''; guardar.disabled = true;
        api().post('/api/secretos', c).then(function (r) {
          valor.value = '';
          App.aviso('Guardado «' + String(c.nombre).trim().toLowerCase() + '». Elegí en la ficha de cada agente quién lo puede usar.');
          hp.cerrar(); recargar(r);
        }).catch(function (e) { e2.textContent = e.message; guardar.disabled = false; });
      } }, 'Guardar');
      App.add(hp.cuerpo,
        h('div.etiqueta-campo', 'Servicio'), h('div', { style: { marginBottom: '14px' } }, elegir),
        otro,
        App.grupoForm([['Nombre', nombre], ['Token', valor], ['Vence', vence]],
          'El nombre es como lo llaman los agentes y los permisos. El token no se vuelve a mostrar: ni a vos, ni a los agentes. El vencimiento es opcional; la oficina te avisa unos días antes.'),
        h('div.modo-aviso', 'Pegalo solo acá: no lo escribas en un chat ni en un archivo. Si lo creás para esto, dale los permisos mínimos que necesites (por ejemplo, en Cloudflare: DNS de una sola zona).'),
        resultado, e2);
      App.add(hp.pie, App.acciones([probar], [App.boton.cancelar(hp, 'Cancelar', function () { valor.value = ''; hp.cerrar(); }), App.boton.principal(guardar)]));
      setTimeout(function () { try { valor.focus({ preventScroll: true }); } catch (e) {} }, 0);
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
      var sub = 'Llamar a ' + s.host + ' con el token. Lo que cambia algo te pide permiso.';
      if (s.estado === 'invalido') sub = 'El token no es válido: reemplazalo en Ajustes › Secretos.';
      return App.renglon({ titulo: 'Usar ' + s.nombre, sub: sub, subError: s.estado === 'invalido', control: sw });
    }
    function dibujar(r) {
      App.vaciar(cont);
      var lista = (r && r.secretos) || [];
      /* un permiso de un secreto que ya no existe: se ve para poder sacarlo */
      var huerfanos = ((App.agente(id) || a).permisos || []).filter(function (p) { return p.indexOf('secreto:') === 0 && !lista.some(function (s) { return 'secreto:' + s.nombre === p; }); });
      if (!lista.length && !huerfanos.length) {
        cont.appendChild(App.renglon({ titulo: 'Todavía no hay secretos', sub: 'Un token de API (Cloudflare, GitHub…) que el agente usa sin verlo',
          control: h('button.btn.chico', { onclick: function () { App.Ajustes.abrir('secretos'); } }, 'Agregar') }));
        return;
      }
      lista.forEach(function (s) { cont.appendChild(fila(s)); });
      huerfanos.forEach(function (p) { cont.appendChild(fila({ nombre: p.slice(8), host: '(ya no existe)', estado: 'invalido' })); });
    }
    if (cache) dibujar(cache); else cont.appendChild(App.cargando(''));
    cargar().then(dibujar).catch(function () { if (!cache) App.vaciar(cont); });
    return el;
  }

  return { pintar: pintar, seccionAgente: seccionAgente, cargar: cargar };
})();
