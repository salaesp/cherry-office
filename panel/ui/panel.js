/* Página del panel: pinta lo que dice /api/panel y manda las acciones. Todo el texto entra con textContent (los nombres de las
   oficinas vienen de Docker: nunca innerHTML). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function h(tag, attrs) {
    var el = document.createElement(tag);
    var hijos = Array.prototype.slice.call(arguments, 2);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') el.className = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    (function poner(lista) {
      lista.forEach(function (c) {
        if (c == null || c === false) return;
        if (Array.isArray(c)) return poner(c);
        el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    })(hijos);
    return el;
  }
  function api(metodo, ruta, cuerpo) {
    return fetch(ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: metodo === 'GET' || metodo === 'DELETE' ? undefined : JSON.stringify(cuerpo || {}) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Algo falló'); return j; }); });
  }
  function accion(btn, f) {
    return function () { btn.disabled = true; f().then(refrescar).catch(function (e) { alert(e.message); }).then(function () { btn.disabled = false; }); };
  }
  function boton(texto, clase, f) { var b = h('button', { class: 'btn ' + (clase || ''), type: 'button' }, texto); b.addEventListener('click', accion(b, f)); return b; }
  function enlace(texto, url, clase) { return h('a', { class: 'btn ' + (clase || ''), href: url, target: '_blank', rel: 'noopener' }, texto); }
  function copiar(texto) { return boton('Copiar', '', function () { return (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject(new Error('No pude copiar'))); }); }
  function aviso(tono, parrafos, acciones) {
    return h('div', { class: 'aviso-caja ' + tono }, parrafos.map(function (t) { return h('p', {}, t); }), acciones && acciones.length ? h('div', { class: 'acciones izq' }, acciones) : null);
  }
  function mb(n) { return n >= 1000 ? (n / 1000).toFixed(1).replace('.', ',') + ' GB' : n + ' MB'; }

  var ultimo = '', ultimoEstado = null;

  function refrescar() {
    return api('GET', '/api/panel').then(function (e) {
      ultimoEstado = e;
      var firma = JSON.stringify(e);
      if (firma === ultimo) return;
      ultimo = firma;
      pintar(e);
    }).catch(function (err) {
      var a = $('avisos'); a.textContent = '';
      a.appendChild(aviso('error', ['No me puedo conectar con el panel.', err.message], [boton('Reintentar', '', refrescar)]));
    });
  }

  function pintar(e) {
    var av = $('avisos'); av.textContent = '';
    if (!e.docker.ok) av.appendChild(aviso('error', [e.docker.error], [boton('Volver a probar', '', refrescar)]));
    else if (e.imagen.construyendo) av.appendChild(aviso('aviso', ['Preparando la imagen de la oficina (la primera vez tarda unos minutos).'].concat(e.imagen.lineas.slice(-1))));
    else if (!e.imagen.existe) av.appendChild(aviso('aviso', ['Falta preparar la imagen de la oficina. Se hace una sola vez.'].concat(e.imagen.error ? ['Última vez falló: ' + e.imagen.error] : []),
      [boton('Preparar imagen', 'primario', function () { return api('POST', '/api/imagen/construir'); })]));
    else {
      var viejas = e.oficinas.filter(function (o) { return o.desactualizada; });
      var corriendoViejas = viejas.filter(function (o) { return o.estado === 'running'; });
      if (e.imagen.vieja) av.appendChild(aviso('aviso', ['El repositorio tiene una versión distinta de la que tiene la imagen (por ejemplo, después de un git pull). Prepará la imagen de nuevo y después actualizá las oficinas.'].concat(e.imagen.error ? ['Última vez falló: ' + e.imagen.error] : []),
        [boton('Preparar imagen', 'primario', function () { return api('POST', '/api/imagen/construir'); })]));
      else if (corriendoViejas.length) av.appendChild(aviso('aviso', [corriendoViejas.length === 1 ? 'La oficina «' + corriendoViejas[0].nombre + '» sigue con la versión anterior.' : corriendoViejas.length + ' oficinas siguen con la versión anterior.',
        'Al actualizar se vuelve a crear su contenedor con la imagen nueva: conserva sus datos, su sesión de Claude, sus dispositivos y su dirección. Se corta unos segundos.'],
        [boton(corriendoViejas.length === 1 ? 'Actualizar' : 'Actualizar todas', 'primario', function () { return api('POST', '/api/oficinas/actualizar'); })]));
    }
    var act = e.actualizacion;
    var ETAPA = { planos: 'trayendo los cambios (git pull)', construyendo: 'preparando la imagen', reinicio: 'rehaciendo las oficinas' };
    if (act && act.corriendo) av.appendChild(aviso('aviso', ['Una oficina pidió actualizar: ' + (ETAPA[act.etapa] || act.etapa) + '…']));
    else if (act && act.ultima && !act.ultima.ok && act.ultima.terminada && Date.now() - act.ultima.terminada < 3600000) {
      var ls = String(act.ultima.salida || '').trim().split('\n');
      av.appendChild(aviso('error', ['La actualización que pidió una oficina no terminó.', ls[ls.length - 1] || '']));
    }
    $('preparar').hidden = !e.docker.ok || !e.imagen.existe || e.imagen.construyendo || e.imagen.vieja;
    pintarOficinas(e);
    pintarVoz(e.voz);
    var hay = e.voz.activo !== null, voz = $('n-voz');
    voz.disabled = !hay;
    if (!hay) voz.checked = false;
    $('n-voz-nota').textContent = hay ? 'Usa el modelo «' + nombreModelo(e.voz) + '» que corre en esta compu.' : 'Primero elegí un modelo en «Voz compartida».';
  }

  function nombreModelo(v) { var m = v.modelos.filter(function (x) { return x.id === v.activo; })[0]; return m ? m.nombre : ''; }

  function pintarOficinas(e) {
    var c = $('oficinas'); c.textContent = '';
    if (!e.docker.ok) return;
    if (e.oficinas.length === 0) { c.appendChild(h('p', { class: 'vacio' }, 'Todavía no hay oficinas. Creá la primera con «Nueva oficina».')); return; }
    var lista = h('div', { class: 'lista' });
    e.oficinas.forEach(function (o) { lista.appendChild(tarjetaOficina(o)); });
    c.appendChild(lista);
  }

  function tarjetaOficina(o) {
    var corriendo = o.estado === 'running';
    var chips = h('div', { class: 'chips' },
      h('span', { class: 'chip ' + (corriendo ? 'ok' : '') }, corriendo ? 'Corriendo' : 'Parada'),
      corriendo ? (o.sesionClaude === true ? h('span', { class: 'chip ok' }, 'Claude conectado') : o.sesionClaude === false ? h('span', { class: 'chip aviso' }, 'Falta iniciar sesión en Claude') : h('span', { class: 'chip' }, 'Arrancando…')) : null,
      o.voz ? h('span', { class: 'chip' }, 'Voz compartida') : null,
      o.desactualizada ? h('span', { class: 'chip aviso' }, 'Versión anterior') : null);
    var cuerpo = [];
    if (corriendo && o.sesionClaude === false) cuerpo.push(h('div', { class: 'bloque' }, h('p', {}, 'Abrí la oficina e iniciá sesión con la cuenta de Claude de quien la va a usar.')));
    if (o.acceso === 'tailscale' || o.acceso === 'internet') cuerpo.push(bloqueTailscale(o));
    if (corriendo && o.protegida) cuerpo.push(bloqueDispositivos(o));
    else if (corriendo) cuerpo.push(h('div', { class: 'bloque' }, h('p', { class: 'sub' }, 'Se creó antes de la protección: no pide vincular dispositivos. Para protegerla, borrala y creala de nuevo.')));
    if (o.acceso === 'red' && o.urlRed) cuerpo.push(h('div', { class: 'bloque' }, h('p', {}, 'En la red de casa: '), h('p', { class: 'dir' }, o.urlRed), h('div', { class: 'acciones izq' }, copiar(o.urlRed))));
    var acciones = h('div', { class: 'acciones izq' },
      corriendo ? (o.protegida ? boton('Abrir', 'primario', function () { return abrirAqui(o); }) : enlace('Abrir', o.url, 'primario')) : null,
      o.desactualizada ? boton('Actualizar', corriendo ? '' : 'primario', function () { return api('POST', '/api/oficinas/' + o.id + '/actualizar'); }) : null,
      corriendo ? boton('Reiniciar', '', function () { return api('POST', '/api/oficinas/' + o.id + '/reiniciar'); }) : null,
      corriendo ? boton('Parar', '', function () { return api('POST', '/api/oficinas/' + o.id + '/parar'); }) : boton('Arrancar', 'primario', function () { return api('POST', '/api/oficinas/' + o.id + '/arrancar'); }),
      boton('Borrar…', 'peligro', function () { return borrar(o); }));
    return h('div', { class: 'tarjeta' }, h('div', { class: 'fila-t' }, h('div', {}, h('p', { class: 'titulo' }, o.nombre), h('p', { class: 'sub' }, 'localhost:' + o.puerto)), chips), cuerpo, acciones);
  }


  /* ---- dispositivos de una oficina protegida ----
     Lo que se muestra (el último código, la lista) vive acá y no en /api/panel, que se vuelve a pintar solo cada pocos segundos. */
  var vinculos = {}, listas = {}, abiertos = {};
  function repintar() { ultimo = ''; if (ultimoEstado) { ultimo = JSON.stringify(ultimoEstado); pintar(ultimoEstado); } }

  /* «Abrir» en una oficina protegida: pide un enlace de un solo uso y lo abre (la ventana se abre antes, para que no la frene el navegador) */
  function abrirAqui(o) {
    var w = window.open('', '_blank');
    return api('POST', '/api/oficinas/' + o.id + '/codigo', { tipo: 'navegador', donde: 'aqui' }).then(function (r) {
      if (w) w.location = r.url; else alert('Abrí este enlace (vale 5 minutos):\n' + r.url);
    }).catch(function (e) { if (w) w.close(); throw e; });
  }

  function pedirCodigo(o, tipo) {
    return api('POST', '/api/oficinas/' + o.id + '/codigo', { tipo: tipo, donde: 'afuera' }).then(function (r) { vinculos[o.id] = r; abiertos[o.id] = true; repintar(); });
  }

  function cargarLista(o) {
    return api('GET', '/api/oficinas/' + o.id + '/dispositivos').then(function (r) { listas[o.id] = r.dispositivos; abiertos[o.id] = true; repintar(); });
  }

  /* el QR lo arma la oficina (un SVG propio): se lee como imagen, nunca como HTML */
  function svg(texto) {
    try {
      var el = new DOMParser().parseFromString(texto, 'image/svg+xml').documentElement;
      if (!el || el.nodeName.toLowerCase() !== 'svg') return null;
      el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'Código QR para vincular');
      return document.importNode(el, true);
    } catch (e) { return null; }
  }

  function fecha(ms) { return ms ? new Date(ms).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }) : 'nunca'; }

  function bloqueDispositivos(o) {
    var d = h('details', { class: 'bloque' });
    if (abiertos[o.id]) d.setAttribute('open', '');
    d.addEventListener('toggle', function () { abiertos[o.id] = d.open; if (d.open && !listas[o.id]) cargarLista(o).catch(function () {}); });
    d.appendChild(h('summary', {}, 'Dispositivos'));
    var v = vinculos[o.id];
    if (v) {
      var texto = v.tipo === 'navegador' ? 'Enlace para otro navegador (vale 5 minutos y se usa una sola vez):'
        : v.tipo === 'celular' ? 'Escaneá este QR con la app de Android (vale 5 minutos y se usa una sola vez):'
        : v.tipo === 'escritorio' ? 'Pegá este enlace en la app de Mac o Windows, en «Conectarme a una oficina» (vale 5 minutos y se usa una sola vez):'
        : 'Código para el charm (vale 5 minutos y se usa una sola vez):';
      var valor = v.tipo === 'charm' ? v.codigo : v.url;
      d.appendChild(aviso('aviso', [texto], [copiar(valor)]));
      var caja = d.lastChild, acc = caja.querySelector('.acciones');
      var qr = v.qr ? svg(v.qr) : null;
      if (qr) caja.insertBefore(h('div', { class: 'qr' }, qr), acc);
      caja.insertBefore(h('p', { class: 'dir' }, valor), acc);
      if (v.tipo === 'charm') caja.insertBefore(h('p', { class: 'sub' }, 'Dirección de la oficina: ' + v.direccion), acc);
    }
    d.appendChild(h('div', { class: 'acciones izq' },
      boton('Enlace para otro navegador', '', function () { return pedirCodigo(o, 'navegador'); }),
      boton('Código para el celular', '', function () { return pedirCodigo(o, 'celular'); }),
      boton('Enlace para la app de escritorio', '', function () { return pedirCodigo(o, 'escritorio'); }),
      boton('Código para el charm', '', function () { return pedirCodigo(o, 'charm'); })));
    var l = listas[o.id];
    if (l && l.length === 0) d.appendChild(h('p', { class: 'sub' }, 'Todavía no hay ninguno vinculado.'));
    (l || []).forEach(function (x) {
      d.appendChild(h('div', { class: 'modelo' }, h('div', {}, h('p', { class: 'titulo' }, x.nombre), h('p', { class: 'sub' }, x.tipo + ' · último uso: ' + fecha(x.ultimoUso))),
        h('div', { class: 'acciones' }, boton('Renombrar', '', function () {
          var n = prompt('Nuevo nombre para «' + x.nombre + '»:', x.nombre);
          n = n == null ? '' : n.trim();
          if (!n || n === x.nombre) return Promise.resolve();
          return api('PATCH', '/api/oficinas/' + o.id + '/dispositivos/' + x.id, { nombre: n }).then(function () { return cargarLista(o); });
        }),
        boton('Revocar', 'peligro', function () {
          if (!confirm('¿Revocar «' + x.nombre + '»? Deja de entrar de inmediato.')) return Promise.resolve();
          return api('DELETE', '/api/oficinas/' + o.id + '/dispositivos/' + x.id).then(function () { return cargarLista(o); });
        }))));
    });
    return d;
  }

  function bloqueTailscale(o) {
    var t = o.tailscale || { estado: 'sin-contenedor' };
    if (t.estado === 'listo') return h('div', { class: 'bloque' }, h('p', {}, o.acceso === 'internet' ? 'Desde cualquier lado (pide un dispositivo vinculado):' : 'Desde su celular o su compu (con Tailscale):'), h('p', { class: 'dir' }, t.direccion), h('div', { class: 'acciones izq' }, copiar(t.direccion), o.protegida ? null : enlace('Abrir', t.direccion)));
    if (t.estado === 'falta-funnel') return aviso('aviso', ['Falta permitir Funnel en esa red de Tailscale (una sola vez). Hasta entonces la dirección no se abre desde afuera.'], [enlace('Habilitar Funnel', t.url, 'primario')]);
    if (t.estado === 'autorizar') return aviso('aviso', ['Falta conectar esta oficina a Tailscale.', 'Abrí el enlace con la cuenta de Tailscale de quien la va a usar (si es tu novia, que lo abra ella o mandáselo).'], [enlace('Autorizar en Tailscale', t.url, 'primario'), copiar(t.url)]);
    if (t.estado === 'falta-https') return aviso('aviso', ['Falta habilitar HTTPS en esa red de Tailscale (una sola vez). Sin eso el celular no deja usar el micrófono.'], [enlace('Habilitar HTTPS', t.url, 'primario')]);
    if (t.estado === 'sin-nombre') return aviso('aviso', ['La red de Tailscale no tiene MagicDNS. Hay que prenderlo en su consola (DNS › MagicDNS).'], [enlace('Abrir la consola', 'https://login.tailscale.com/admin/dns')]);
    if (t.estado === 'parado') return h('div', { class: 'bloque' }, h('p', {}, 'Tailscale está parado con la oficina.'));
    return h('div', { class: 'bloque' }, h('p', {}, 'Conectando con Tailscale…'));
  }

  function borrar(o) {
    if (!confirm('¿Borrar la oficina «' + o.nombre + '»?')) return Promise.resolve();
    var datos = confirm('¿Borrar también sus datos? Incluye su sesión de Claude, sus oficinas y su historial, y no se puede deshacer.\n\nAceptar = borrar todo · Cancelar = dejar los datos guardados');
    return api('DELETE', '/api/oficinas/' + o.id + (datos ? '?datos=1' : '')).then(function () {
      if (o.acceso === 'tailscale' || o.acceso === 'internet') alert('Listo. Para que no quede colgada, sacá la máquina «oficina-' + o.id + '» de la consola de Tailscale de esa cuenta.');
    });
  }

  function pintarVoz(v) {
    var c = $('voz'); c.textContent = '';
    var t = h('div', { class: 'tarjeta' });
    var ins = v.instalador;
    function instalarBtn(que, texto, clase) { return boton(texto, clase, function () { return api('POST', '/api/voz/instalar', { que: que }); }); }
    if (!v.binario) {
      var partes = ['Falta whisper.cpp, el programa que transcribe en esta compu (con su GPU).'];
      var acc = [];
      if (ins.instalando === 'whisper-cpp') partes.push('Instalando… ' + ins.linea);
      else if (!ins.brew) { partes.push('Para instalarlo desde acá hace falta Homebrew (se instala una vez, desde su página).'); acc.push(enlace('Instalar Homebrew', 'https://brew.sh', 'primario')); }
      else { if (ins.error) partes.push(ins.error); acc.push(instalarBtn('whisper-cpp', 'Instalar whisper.cpp', 'primario')); }
      t.appendChild(aviso('aviso', partes, acc));
    }
    else if (v.activo === null) t.appendChild(h('p', { class: 'sub' }, 'Elegí un modelo y usalo: todas las oficinas que creen con «voz compartida» lo van a compartir.'));
    var s = v.servidor;
    if (v.activo !== null) {
      var texto = s.estado === 'listo' ? 'Funcionando con el modelo «' + nombreModelo(v) + '».' : s.estado === 'arrancando' ? 'Arrancando el modelo…' : s.estado === 'error' ? 'No pudo arrancar: ' + s.error : 'Apagada.';
      t.appendChild(h('div', { class: 'bloque' }, h('p', {}, texto), h('div', { class: 'acciones izq' },
        s.estado === 'listo' ? boton('Probar desde una oficina', '', function () { return api('POST', '/api/voz/probar').then(function (r) { alert(r.ok ? 'Las oficinas llegan a la voz.' : r.error); }); }) : null,
        boton('Apagar la voz', '', function () { return api('POST', '/api/voz/apagar'); }))));
    }
    if (v.binario && !v.ffmpeg) {
      t.appendChild(h('div', { class: 'bloque' }, h('p', {}, ins.instalando === 'ffmpeg' ? 'Instalando ffmpeg… ' + ins.linea : 'Con ffmpeg también se entienden las notas de voz de WhatsApp.'),
        ins.error && ins.instalando !== 'ffmpeg' ? h('p', { class: 'error' }, ins.error) : null,
        ins.instalando === null && ins.brew ? h('div', { class: 'acciones izq' }, instalarBtn('ffmpeg', 'Instalar ffmpeg')) : null));
    }
    var lista = h('div', {});
    v.modelos.forEach(function (m) {
      var der;
      if (m.estado === 'descargando') der = h('div', { style: 'min-width:160px' }, h('div', { class: 'barra' }, h('i', { style: 'width:' + Math.min(100, Math.round(m.bajado / m.total * 100)) + '%' })), h('small', {}, Math.round(m.bajado / m.total * 100) + '% de ' + mb(m.mb)));
      else if (m.estado === 'listo') der = h('div', { class: 'acciones' }, m.activo ? h('span', { class: 'chip ok' }, 'En uso') : [boton('Usar este', 'primario', function () { return api('POST', '/api/voz/activar', { id: m.id }); }), boton('Borrar', '', function () { return api('POST', '/api/voz/borrar', { id: m.id }); })]);
      else der = h('div', { class: 'acciones' }, m.estado === 'error' ? h('small', { class: 'error' }, m.error) : null, boton('Descargar (' + mb(m.mb) + ')', '', function () { return api('POST', '/api/voz/descargar', { id: m.id }); }));
      lista.appendChild(h('div', { class: 'modelo' }, h('div', {}, h('p', { class: 'titulo' }, m.nombre), h('p', { class: 'sub' }, m.nota)), der));
    });
    t.appendChild(lista);
    c.appendChild(t);
  }

  /* ---- nueva oficina ---- */
  var form = $('nueva');
  function acceso() { return form.querySelector('input[name=acceso]:checked').value; }
  function mostrarForm(si) { form.hidden = !si; if (si) { $('n-nombre').focus(); } }
  $('nueva-abrir').addEventListener('click', function () { mostrarForm(form.hidden); });
  $('nueva-cancelar').addEventListener('click', function () { mostrarForm(false); form.reset(); $('n-error').textContent = ''; });
  form.addEventListener('change', function () { $('n-avanzado').hidden = acceso() !== 'tailscale' && acceso() !== 'internet'; });
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var b = $('n-crear'); b.disabled = true; b.textContent = 'Creando…'; $('n-error').textContent = '';
    api('POST', '/api/oficinas', { nombre: $('n-nombre').value, acceso: acceso(), voz: $('n-voz').checked, claveAuth: $('n-clave').value })
      .then(function () { form.reset(); $('n-avanzado').hidden = true; mostrarForm(false); return refrescar(); })
      .catch(function (e) { $('n-error').textContent = e.message; })
      .then(function () { b.disabled = false; b.textContent = 'Crear oficina'; });
  });

  $('preparar').addEventListener('click', accion($('preparar'), function () {
    if (!confirm('¿Preparar la imagen de nuevo? Hace falta después de actualizar el repositorio (git pull). Tarda unos minutos; las oficinas siguen andando mientras tanto.')) return Promise.resolve();
    return api('POST', '/api/imagen/construir');
  }));

  refrescar();
  setInterval(refrescar, 3000);
})();
