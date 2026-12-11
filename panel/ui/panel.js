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
    return function () { btn.disabled = true; cerrarMenu(); Promise.resolve().then(f).then(refrescar).catch(function (e) { alert(e.message); }).then(function () { btn.disabled = false; }); };
  }
  function boton(texto, clase, f) { var b = h('button', { class: 'btn ' + (clase || ''), type: 'button' }, texto); b.addEventListener('click', accion(b, f)); return b; }
  function enlace(texto, url, clase) { return h('a', { class: 'btn ' + (clase || ''), href: url, target: '_blank', rel: 'noopener' }, texto); }
  function copiar(texto, clase) {
    var b = h('button', { class: 'btn ' + (clase || 'chico'), type: 'button' }, 'Copiar');
    b.addEventListener('click', function () {
      (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject(new Error('No pude copiar')))
        .then(function () { b.textContent = 'Copiado'; setTimeout(function () { b.textContent = 'Copiar'; }, 1500); })
        .catch(function (e) { alert(e.message); });
    });
    return b;
  }
  /* tono: info | aviso | error | ok. El primer párrafo va en negrita; los demás, más suaves. */
  var ICONO = { info: 'i', aviso: '!', error: '!', ok: '✓' };
  function aviso(tono, parrafos, acciones) {
    return h('div', { class: 'aviso-caja ' + tono }, h('span', { class: 'aviso-ico', 'aria-hidden': 'true' }, ICONO[tono] || 'i'),
      h('div', { class: 'aviso-txt' }, parrafos.filter(Boolean).map(function (t) { return h('p', {}, t); }), acciones && acciones.filter(Boolean).length ? h('div', { class: 'acciones' }, acciones) : null));
  }
  function mb(n) { return n >= 1000 ? (n / 1000).toFixed(1).replace('.', ',') + ' GB' : n + ' MB'; }

  /* ---- menú «⋯» (uno abierto a la vez; se cierra al tocar afuera) ---- */
  var menuAbierto = null;
  function cerrarMenu() { if (menuAbierto) { menuAbierto.hidden = true; menuAbierto = null; } }
  document.addEventListener('click', function (e) { if (menuAbierto && !menuAbierto.parentNode.contains(e.target)) cerrarMenu(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') cerrarMenu(); });
  function menu(items) {
    var lista = h('div', { class: 'menu', role: 'menu', hidden: true });
    items.forEach(function (it) {
      if (it === '-') { lista.appendChild(h('hr')); return; }
      if (!it) return;
      var b = h('button', { type: 'button', role: 'menuitem', class: it.peligro ? 'peligro' : '' }, it.texto);
      b.addEventListener('click', accion(b, it.f));
      lista.appendChild(b);
    });
    var abrir = h('button', { class: 'btn icono', type: 'button', 'aria-label': 'Más acciones', title: 'Más acciones' }, '⋯');
    abrir.addEventListener('click', function (e) {
      e.stopPropagation();
      var estaba = menuAbierto === lista;
      cerrarMenu();
      if (!estaba) { lista.hidden = false; menuAbierto = lista; }
    });
    return h('div', { class: 'menu-env' }, abrir, lista);
  }

  var ultimo = '', ultimoEstado = null;

  function refrescar() {
    return api('GET', '/api/panel').then(function (e) {
      ultimoEstado = e;
      var firma = JSON.stringify(e);
      if (firma === ultimo || menuAbierto) return;   // con un menú abierto no se repinta (se cerraría solo)
      ultimo = firma;
      pintar(e);
    }).catch(function (err) {
      var a = $('avisos'); a.textContent = '';
      a.appendChild(aviso('error', ['No me puedo conectar con el panel.', err.message], [boton('Reintentar', '', refrescar)]));
      pintarDocker(null);
    });
  }

  function pintarDocker(d) {
    var p = $('estado-docker'); p.textContent = '';
    if (!d) p.append(h('span', { class: 'punto error' }), h('span', {}, 'Sin conexión'));
    else if (d.ok) p.append(h('span', { class: 'punto ok' }), h('span', {}, 'Docker ' + (d.version || 'listo')));
    else p.append(h('span', { class: 'punto error' }), h('span', {}, 'Docker no responde'));
  }

  function pintar(e) {
    pintarDocker(e.docker);
    var av = $('avisos'); av.textContent = '';
    if (!e.docker.ok) av.appendChild(aviso('error', [e.docker.error], [boton('Volver a probar', '', refrescar)]));
    else if (e.imagen.construyendo) av.appendChild(aviso('info', ['Preparando la imagen de la oficina…', e.imagen.lineas.slice(-1)[0] || 'La primera vez tarda unos minutos.']));
    else if (!e.imagen.existe) av.appendChild(aviso('aviso', ['Falta preparar la imagen de la oficina', 'Se hace una sola vez y tarda unos minutos.'].concat(e.imagen.error ? ['La última vez falló: ' + e.imagen.error] : []),
      [boton('Preparar imagen', 'primario', function () { return api('POST', '/api/imagen/construir'); })]));
    else {
      var viejas = e.oficinas.filter(function (o) { return o.desactualizada && o.estado === 'running'; });
      if (e.imagen.vieja) av.appendChild(aviso('aviso', ['Hay una versión nueva en el repositorio', 'Prepará la imagen de nuevo y después actualizá las oficinas.'].concat(e.imagen.error ? ['La última vez falló: ' + e.imagen.error] : []),
        [boton('Preparar imagen', 'primario', function () { return api('POST', '/api/imagen/construir'); })]));
      else if (viejas.length) av.appendChild(aviso('aviso', [viejas.length === 1 ? '«' + viejas[0].nombre + '» sigue con la versión anterior' : viejas.length + ' oficinas siguen con la versión anterior',
        'Se vuelve a crear su contenedor con la imagen nueva: conserva sus datos, su sesión de Claude, sus dispositivos y su dirección. Se corta unos segundos.'],
        [boton(viejas.length === 1 ? 'Actualizar' : 'Actualizar todas', 'primario', function () { return api('POST', '/api/oficinas/actualizar'); })]));
    }
    var act = e.actualizacion;
    var ETAPA = { planos: 'Trayendo los cambios del repositorio.', construyendo: 'Preparando la imagen.', reinicio: 'Rehaciendo las oficinas.' };
    if (act && act.corriendo) av.appendChild(aviso('info', ['Una oficina pidió actualizar', ETAPA[act.etapa] || act.etapa]));
    else if (act && act.ultima && !act.ultima.ok && act.ultima.terminada && Date.now() - act.ultima.terminada < 3600000) {
      var ls = String(act.ultima.salida || '').trim().split('\n');
      av.appendChild(aviso('error', ['La actualización que pidió una oficina no terminó', ls[ls.length - 1] || '']));
    }
    $('preparar').hidden = !e.docker.ok || !e.imagen.existe || e.imagen.construyendo || e.imagen.vieja;
    $('cuenta').textContent = e.docker.ok && e.oficinas.length ? String(e.oficinas.length) : '';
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
    if (e.oficinas.length === 0) {
      c.appendChild(h('div', { class: 'vacio' }, h('p', {}, 'Todavía no hay oficinas'), h('p', { class: 'sub' }, 'Creá la primera con «Nueva oficina».')));
      return;
    }
    var lista = h('div', { class: 'lista' });
    e.oficinas.forEach(function (o) { lista.appendChild(tarjetaOficina(o)); });
    c.appendChild(lista);
  }

  /* un color por oficina, siempre el mismo (sale del id) */
  var COLORES = ['#3f5f86', '#2d7f86', '#3d8a5a', '#b3542c', '#8a5a9e', '#a46a12', '#5b6b7a', '#b3362c'];
  function color(id) { var n = 0; for (var i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) >>> 0; return COLORES[n % COLORES.length]; }
  function iniciales(nombre) {
    var p = String(nombre).replace(/^oficina (de |del )?/i, '').trim().split(/\s+/).filter(Boolean);
    return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase();
  }
  var ACCESO = { local: 'Solo esta compu', red: 'Wifi de casa', tailscale: 'Tailscale', internet: 'Internet' };

  function tarjetaOficina(o) {
    var corriendo = o.estado === 'running';
    var estado = !corriendo ? ['', 'Parada'] : o.sesionClaude === true ? ['ok', 'Funcionando'] : o.sesionClaude === false ? ['aviso', 'Falta iniciar sesión en Claude'] : ['aviso vivo', 'Arrancando…'];
    var meta = h('div', { class: 'ofi-meta' }, h('span', { class: 'punto ' + estado[0] }), h('span', {}, estado[1]),
      h('span', { class: 'sep' }, '·'), h('span', {}, ACCESO[o.acceso] || o.acceso),
      o.voz ? [h('span', { class: 'sep' }, '·'), h('span', {}, 'Voz compartida')] : null);
    var nombre = h('div', { class: 'ofi-nombre' }, o.nombre, o.desactualizada ? h('span', { class: 'insignia aviso' }, 'Versión anterior') : null);

    var acc = h('div', { class: 'ofi-acc' },
      o.desactualizada ? boton('Actualizar', corriendo ? '' : 'primario', function () { return api('POST', '/api/oficinas/' + o.id + '/actualizar'); }) : null,
      corriendo ? (o.protegida ? boton('Abrir', 'primario', function () { return abrirAqui(o); }) : enlace('Abrir', o.url, 'primario'))
        : boton('Arrancar', o.desactualizada ? '' : 'primario', function () { return api('POST', '/api/oficinas/' + o.id + '/arrancar'); }),
      menu([
        corriendo ? { texto: 'Reiniciar', f: function () { return api('POST', '/api/oficinas/' + o.id + '/reiniciar'); } } : null,
        corriendo ? { texto: 'Parar', f: function () { return api('POST', '/api/oficinas/' + o.id + '/parar'); } } : null,
        corriendo ? '-' : null,
        { texto: 'Borrar…', peligro: true, f: function () { return borrar(o); } }]));

    var cuerpo = [];
    if (corriendo && o.sesionClaude === false) cuerpo.push(aviso('aviso', ['Falta iniciar sesión en Claude', 'Abrí la oficina e iniciá sesión con la cuenta de Claude de quien la va a usar. Se hace una sola vez.']));
    var ts = (o.acceso === 'tailscale' || o.acceso === 'internet') ? avisoTailscale(o) : null;
    if (ts) cuerpo.push(ts);
    var filas = [h('div', { class: 'fila' }, h('span', { class: 'fila-rot' }, 'En esta compu'), h('span', { class: 'fila-val mono' }, 'localhost:' + o.puerto))];
    var dir = direccion(o);
    if (dir) filas.push(h('div', { class: 'fila' }, h('span', { class: 'fila-rot' }, dir.rot), h('span', { class: 'fila-val mono' }, dir.url), copiar(dir.url)));
    if (corriendo && o.protegida) filas.push(bloqueDispositivos(o));
    else if (corriendo) filas.push(h('div', { class: 'fila' }, h('span', { class: 'sub' }, 'Se creó antes de la protección: no pide vincular dispositivos. Para protegerla, borrala y creala de nuevo.')));
    cuerpo.push(h('div', { class: 'filas' }, filas));

    return h('div', { class: 'ofi' },
      h('div', { class: 'ofi-cab' }, h('div', { class: 'avatar' + (corriendo ? '' : ' apagado'), style: 'background:' + color(o.id) }, iniciales(o.nombre)),
        h('div', { class: 'ofi-txt' }, nombre, meta), acc),
      h('div', { class: 'ofi-cuerpo' }, cuerpo));
  }

  function direccion(o) {
    var t = o.tailscale;
    if (t && (t.estado === 'listo' || t.estado === 'falta-https' || t.estado === 'falta-funnel') && t.dns) return { rot: o.acceso === 'internet' ? 'Desde internet' : 'Con Tailscale', url: t.direccion || 'https://' + t.dns };
    if (o.acceso === 'red' && o.urlRed) return { rot: 'En el wifi', url: o.urlRed };
    return null;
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
  var TIPO = { navegador: 'Navegador', celular: 'Celular', escritorio: 'App de escritorio', charm: 'Charm' };

  function bloqueDispositivos(o) {
    var d = h('details', {});
    if (abiertos[o.id]) d.setAttribute('open', '');
    d.addEventListener('toggle', function () { abiertos[o.id] = d.open; if (d.open && !listas[o.id]) cargarLista(o).catch(function () {}); });
    var l = listas[o.id];
    d.appendChild(h('summary', {}, h('span', { class: 'fila-rot' }, 'Dispositivos'), h('span', { class: 'fila-val' }, l ? (l.length === 0 ? 'Ninguno vinculado' : l.length === 1 ? '1 vinculado' : l.length + ' vinculados') : 'Vincular un celular, otra compu o el charm')));
    var cuerpo = h('div', { class: 'det-cuerpo' });
    var v = vinculos[o.id];
    if (v) {
      var texto = v.tipo === 'navegador' ? 'Enlace para otro navegador. Vale 5 minutos y se usa una sola vez.'
        : v.tipo === 'celular' ? 'Escaneá este QR con la app de Android. Vale 5 minutos y se usa una sola vez.'
        : v.tipo === 'escritorio' ? 'Pegá este enlace en la app de Mac o Windows, en «Conectarme a una oficina». Vale 5 minutos.'
        : 'Código para el charm. Vale 5 minutos y se usa una sola vez.';
      var valor = v.tipo === 'charm' ? v.codigo : v.url;
      var qr = v.qr ? svg(v.qr) : null;
      cuerpo.appendChild(h('div', { class: 'vinculo' }, h('p', { class: 'sub' }, texto), qr ? h('div', { class: 'qr' }, qr) : null,
        h('p', { class: 'dir' }, valor), v.tipo === 'charm' ? h('p', { class: 'sub' }, 'Dirección de la oficina: ' + v.direccion) : null,
        h('div', { class: 'acciones' }, copiar(valor))));
    }
    cuerpo.appendChild(h('div', { class: 'acciones' }, h('span', { class: 'sub' }, 'Vincular:'),
      boton('Otro navegador', 'chico', function () { return pedirCodigo(o, 'navegador'); }),
      boton('Celular', 'chico', function () { return pedirCodigo(o, 'celular'); }),
      boton('App de escritorio', 'chico', function () { return pedirCodigo(o, 'escritorio'); }),
      boton('Charm', 'chico', function () { return pedirCodigo(o, 'charm'); })));
    if (l && l.length) cuerpo.appendChild(h('div', {}, l.map(function (x) {
      return h('div', { class: 'disp' }, h('div', { class: 'disp-txt' }, h('b', {}, x.nombre), h('span', { class: 'sub' }, (TIPO[x.tipo] || x.tipo) + ' · último uso: ' + fecha(x.ultimoUso))),
        h('button', { class: 'enlace', type: 'button', onclick: function () {
          var n = prompt('Nuevo nombre para «' + x.nombre + '»:', x.nombre);
          n = n == null ? '' : n.trim();
          if (!n || n === x.nombre) return;
          api('PATCH', '/api/oficinas/' + o.id + '/dispositivos/' + x.id, { nombre: n }).then(function () { return cargarLista(o); }).catch(function (e) { alert(e.message); });
        } }, 'Renombrar'),
        h('button', { class: 'enlace peligro', type: 'button', onclick: function () {
          if (!confirm('¿Revocar «' + x.nombre + '»? Deja de entrar de inmediato.')) return;
          api('DELETE', '/api/oficinas/' + o.id + '/dispositivos/' + x.id).then(function () { return cargarLista(o); }).catch(function (e) { alert(e.message); });
        } }, 'Revocar'));
    })));
    d.appendChild(cuerpo);
    return d;
  }

  function avisoTailscale(o) {
    var t = o.tailscale || { estado: 'sin-contenedor' };
    if (t.estado === 'listo') return null;
    if (t.estado === 'falta-funnel') return aviso('aviso', ['Falta permitir Funnel en esa red de Tailscale', 'Se hace una sola vez. Hasta entonces la dirección no se abre desde afuera.'], [enlace('Habilitar Funnel', t.url, 'primario')]);
    if (t.estado === 'autorizar') return aviso('aviso', ['Falta conectar esta oficina a Tailscale', 'Abrí el enlace con la cuenta de Tailscale de quien la va a usar, o mandáselo para que lo abra.'], [enlace('Autorizar en Tailscale', t.url, 'primario'), copiar(t.url, ' ')]);
    if (t.estado === 'falta-https') return aviso('aviso', ['Falta habilitar HTTPS en esa red de Tailscale', 'Se hace una sola vez. Sin eso el celular no deja usar el micrófono.'], [enlace('Habilitar HTTPS', t.url, 'primario')]);
    if (t.estado === 'sin-nombre') return aviso('aviso', ['La red de Tailscale no tiene MagicDNS', 'Hay que prenderlo en su consola (DNS › MagicDNS).'], [enlace('Abrir la consola', 'https://login.tailscale.com/admin/dns')]);
    if (t.estado === 'parado') return null;
    return aviso('info', ['Conectando con Tailscale…']);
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
    var t = h('div', { class: 'voz' });
    var ins = v.instalador;
    function instalarBtn(que, texto, clase) { return boton(texto, clase, function () { return api('POST', '/api/voz/instalar', { que: que }); }); }
    if (!v.binario) {
      var partes = ['Falta whisper.cpp', 'Es el programa que transcribe en esta compu, con su GPU.'];
      var acc = [];
      if (ins.instalando === 'whisper-cpp') partes.push('Instalando… ' + ins.linea);
      else if (!ins.brew) { partes.push('Para instalarlo desde acá hace falta Homebrew (se instala una vez, desde su página).'); acc.push(enlace('Instalar Homebrew', 'https://brew.sh', 'primario')); }
      else { if (ins.error) partes.push(ins.error); acc.push(instalarBtn('whisper-cpp', 'Instalar whisper.cpp', 'primario')); }
      t.appendChild(aviso('aviso', partes, acc));
    }
    var s = v.servidor;
    if (v.activo !== null) {
      var est = s.estado === 'listo' ? ['ok', 'Funcionando', 'Con el modelo «' + nombreModelo(v) + '».'] : s.estado === 'arrancando' ? ['aviso vivo', 'Arrancando…', 'Cargando el modelo «' + nombreModelo(v) + '».']
        : s.estado === 'error' ? ['error', 'No pudo arrancar', s.error] : ['', 'Apagada', ''];
      t.appendChild(h('div', { class: 'voz-estado' }, h('span', { class: 'punto ' + est[0] }),
        h('div', { class: 'aviso-txt' }, h('p', {}, est[1]), est[2] ? h('p', {}, est[2]) : null),
        h('div', { class: 'acciones' },
          s.estado === 'listo' ? boton('Probar', '', function () { return api('POST', '/api/voz/probar').then(function (r) { alert(r.ok ? 'Las oficinas llegan a la voz.' : r.error); }); }) : null,
          boton('Apagar', '', function () { return api('POST', '/api/voz/apagar'); }))));
    } else if (v.binario) {
      t.appendChild(h('div', { class: 'voz-estado' }, h('span', { class: 'punto' }), h('div', { class: 'aviso-txt' }, h('p', {}, 'Sin voz compartida'), h('p', {}, 'Bajá un modelo y tocá «Usar»: las oficinas que creen con voz compartida lo van a usar.'))));
    }
    var lista = h('div', { class: 'modelos' });
    v.modelos.forEach(function (m) {
      var der;
      if (m.estado === 'descargando') {
        var pct = Math.min(100, Math.round(m.bajado / m.total * 100));
        der = [h('span', { class: 'tam' }, pct + '%'), h('div', { class: 'barra' }, h('i', { style: 'width:' + pct + '%' }))];
      } else if (m.estado === 'listo') {
        der = m.activo ? [h('span', { class: 'tam' }, mb(m.mb))]
          : [h('button', { class: 'enlace', type: 'button', onclick: function () { api('POST', '/api/voz/borrar', { id: m.id }).then(refrescar).catch(function (e) { alert(e.message); }); } }, 'Borrar'),
            h('span', { class: 'tam' }, mb(m.mb)), boton('Usar', 'chico primario', function () { return api('POST', '/api/voz/activar', { id: m.id }); })];
      } else {
        der = [m.estado === 'error' ? h('small', { class: 'error' }, m.error) : null, h('span', { class: 'tam' }, mb(m.mb)), boton('Descargar', 'chico', function () { return api('POST', '/api/voz/descargar', { id: m.id }); })];
      }
      lista.appendChild(h('div', { class: 'modelo' },
        h('div', { class: 'modelo-txt' }, h('b', {}, m.nombre, m.activo ? h('span', { class: 'insignia ok' }, 'En uso') : null), h('span', { class: 'sub' }, m.nota)),
        h('div', { class: 'modelo-der' }, der)));
    });
    t.appendChild(lista);
    if (v.binario && !v.ffmpeg) {
      t.appendChild(h('div', { class: 'voz-pie' },
        h('span', { class: 'sub', style: 'flex:1' }, ins.instalando === 'ffmpeg' ? 'Instalando ffmpeg… ' + ins.linea : 'Con ffmpeg también se entienden las notas de voz de WhatsApp.'),
        ins.error && ins.instalando !== 'ffmpeg' ? h('small', { class: 'error' }, ins.error) : null,
        ins.instalando === null && ins.brew ? instalarBtn('ffmpeg', 'Instalar ffmpeg', 'chico') : null));
    }
    c.appendChild(t);
  }

  /* ---- nueva oficina (diálogo) ---- */
  var dlg = $('nueva-dlg'), form = $('nueva');
  function acceso() { return form.querySelector('input[name=acceso]:checked').value; }
  function cerrarForm() { form.reset(); $('n-avanzado').hidden = true; $('n-error').textContent = ''; if (dlg.open) dlg.close(); }
  $('nueva-abrir').addEventListener('click', function () { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); $('n-nombre').focus(); });
  $('nueva-cancelar').addEventListener('click', cerrarForm);
  dlg.addEventListener('click', function (e) { if (e.target === dlg) cerrarForm(); });   // tocar el velo cierra
  form.addEventListener('change', function () { $('n-avanzado').hidden = acceso() !== 'tailscale' && acceso() !== 'internet'; });
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var b = $('n-crear'); b.disabled = true; b.textContent = 'Creando…'; $('n-error').textContent = '';
    api('POST', '/api/oficinas', { nombre: $('n-nombre').value, acceso: acceso(), voz: $('n-voz').checked, claveAuth: $('n-clave').value })
      .then(function () { cerrarForm(); return refrescar(); })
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
