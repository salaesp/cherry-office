/* El charm por Bluetooth, desde Ajustes › Dispositivos (Web Bluetooth: Chrome en Android, o en la compu; el iPhone no lo tiene).
   - Sumar charm: elige el charm, se vincula (el mismo número en las dos pantallas), le pasa el wifi, las direcciones de la oficina
     y un código de un solo uso (POST /api/dispositivos/codigo {tipo: 'charm'}), y sigue cómo va hasta que queda andando.
   - Puente: con esta pantalla abierta, el charm usa el celu para llegar a la oficina cuando no tiene wifi (en la calle). Solo
     pasa pedidos a /api/charm/* (y el canje del código al sumarlo), sin la sesión de este navegador: van con el acceso del charm.
   El protocolo (UUID, características, cómo se parten los mensajes) está en firmware/charm/ble_charm.h y docs/charm.md. */
window.App = window.App || {};
App.CharmBle = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  function uuid(n) { return 'c4a7000' + n + '-6b1d-4f3e-9a52-3c7e1d0f8b21'; }
  var SERVICIO = uuid(1), INFO = uuid(2), REDES = uuid(3), CONFIG = uuid(4), ESTADO = uuid(5), SALIDA = uuid(6), ENTRADA = uuid(7);
  var PEDAZO = 180;                    // lo que se manda por escritura (entra en cualquier MTU que negocie Android)
  var codificar = new TextEncoder(), decodificar = new TextDecoder();

  function disponible() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }
  var NO_HAY = 'Para esto hace falta Chrome en un celular Android (o en la compu). El iPhone no deja usar Bluetooth desde una página.';

  function espera(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function leerJson(c) { return c.readValue().then(function (v) { return JSON.parse(decodificar.decode(v)); }); }

  /* Elige el charm y se conecta. Devuelve {dev, servicio, car: {nombre: característica}}. La primera lectura cifrada dispara el
     vínculo: Android muestra el número y el charm también. */
  function conectar() {
    return navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICIO] }] }).then(conectarA);
  }
  /* Se conecta (o se vuelve a conectar) a un charm ya elegido. */
  function conectarA(dev) {
    return dev.gatt.connect().then(function (g) { return g.getPrimaryService(SERVICIO); }).then(function (s) {
      var car = {};
      return Promise.all([INFO, REDES, CONFIG, ESTADO, SALIDA, ENTRADA].map(function (u) {
        return s.getCharacteristic(u).then(function (c) { car[u] = c; });
      })).then(function () { return { dev: dev, servicio: s, car: car }; });
    });
  }

  function desconectar(c) { try { if (c && c.dev.gatt.connected) c.dev.gatt.disconnect(); } catch (e) { /* ya estaba */ } }

  /* ---------------- el puente ----------------
     Los pedidos del charm llegan por SALIDA en pedazos (primer byte: bit 0 «primero», bit 1 «último»): una cabecera JSON
     {m, r, t, a}, un salto de línea y el cuerpo. Se hacen acá con fetch (sin las cookies de este navegador) y la respuesta vuelve
     por ENTRADA igual: {s, t}, un salto y el cuerpo. */
  function permitida(ruta) { return typeof ruta === 'string' && /^\/api\/(charm(\/|\?|$)|dispositivos\/canjear$)/.test(ruta); }

  function Puente(c, alPedido) {
    var partes = [], cola = Promise.resolve(), activo = false, n = 0;
    function juntar(v) {
      var b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      if (b[0] & 1) partes = [];
      partes.push(b.slice(1));
      if (b[0] & 2) {
        var largo = partes.reduce(function (a, p) { return a + p.length; }, 0), todo = new Uint8Array(largo), off = 0;
        partes.forEach(function (p) { todo.set(p, off); off += p.length; });
        partes = [];
        cola = cola.then(function () { return atender(todo); }).catch(function () { /* el siguiente sigue */ });
      }
    }
    function atender(todo) {
      var salto = todo.indexOf(10), cab = {};
      try { cab = JSON.parse(decodificar.decode(todo.subarray(0, salto))); } catch (e) { return contestar({ s: -1, e: 'pedido mal armado' }); }
      if (!permitida(cab.r)) return contestar({ s: 403, t: 'application/json' }, codificar.encode(JSON.stringify({ error: 'el puente no pasa eso' })));
      var op = { method: cab.m || 'GET', headers: {}, credentials: 'omit', cache: 'no-store' };
      if (cab.t) op.headers['Content-Type'] = cab.t;
      if (cab.a) op.headers.Authorization = cab.a;
      if (op.method !== 'GET') op.body = todo.subarray(salto + 1);
      n++; if (alPedido) alPedido(n, cab.r);
      return fetch(cab.r, op).then(function (r) {
        return r.arrayBuffer().then(function (b) { return contestar({ s: r.status, t: r.headers.get('Content-Type') || '' }, new Uint8Array(b)); });
      }, function (e) { return contestar({ s: -1, e: 'el celu no llegó a la oficina' }); });
    }
    function contestar(cab, cuerpo) {
      var c1 = codificar.encode(JSON.stringify(cab) + '\n'), todo = new Uint8Array(c1.length + (cuerpo ? cuerpo.length : 0));
      todo.set(c1, 0); if (cuerpo) todo.set(cuerpo, c1.length);
      var p = Promise.resolve();
      for (var off = 0; off < todo.length || off === 0; off += PEDAZO) {
        (function (off) {
          var k = Math.min(PEDAZO, todo.length - off), b = new Uint8Array(k + 1);
          b[0] = (off === 0 ? 1 : 0) | (off + k >= todo.length ? 2 : 0);
          b.set(todo.subarray(off, off + k), 1);
          p = p.then(function () { return c.car[ENTRADA].writeValueWithoutResponse(b); });
        })(off);
        if (todo.length === 0) break;
      }
      return p;
    }
    var escucha = function (ev) { juntar(ev.target.value); };
    return {
      iniciar: function () {
        if (activo) return Promise.resolve();
        activo = true;
        c.car[SALIDA].addEventListener('characteristicvaluechanged', escucha);
        return c.car[SALIDA].startNotifications();
      },
      parar: function () {
        if (!activo) return; activo = false;
        c.car[SALIDA].removeEventListener('characteristicvaluechanged', escucha);
        c.car[SALIDA].stopNotifications().catch(function () {});
      },
      pedidos: function () { return n; }
    };
  }

  /* Que el celu no apague la pantalla (y con ella la página) mientras hace de puente. */
  function pantallaPrendida() {
    if (!navigator.wakeLock) return Promise.resolve(null);
    return navigator.wakeLock.request('screen').catch(function () { return null; });
  }

  /* ---------------- Sumar charm ---------------- */
  function sumar(hjPadre, alTerminar) {
    if (!disponible()) { App.aviso(NO_HAY, true); return; }
    var hj = App.empujar(hjPadre, { titulo: 'Sumar charm', ancho: 520, alCerrar: function () { cerrado = true; if (puente) puente.parar(); desconectar(con); } });
    var cuerpo = h('div.aj-bloques'), err = h('div.error-txt'), con = null, puente = null, cerrado = false;
    App.add(hj.cuerpo, cuerpo, err);
    function paso(titulo, texto, extra) {
      App.add(App.vaciar(cuerpo), h('div.aj-grupo', h('b', titulo), texto ? h('p.ayuda', texto) : null, extra || null));
    }
    function fallo(e) {
      if (cerrado) return;
      var m = e && e.name === 'NotFoundError' ? 'No elegiste ningún charm.' : e && e.name === 'SecurityError' ? 'El navegador no dejó usar Bluetooth.' : (e && e.message) || String(e);
      err.textContent = m;
    }

    paso('Buscando el charm', 'Prendelo y tenelo cerca. Va a aparecer en la lista del navegador como «Charm-…».');
    conectar().then(function (c) {
      con = c;
      paso('Vinculando', 'Si el celu te muestra un número, fijate que sea el mismo que en el charm y aceptá en los dos.');
      return leerJson(c.car[INFO]);
    }).then(function () {
      paso('Buscando redes', 'El charm está mirando qué wifi tiene cerca.');
      var intentos = 0;
      function redes() {
        return leerJson(con.car[REDES]).then(function (r) {
          if (r.listo || ++intentos > 12) return r.redes || [];
          return espera(1200).then(redes);
        });
      }
      return redes();
    }).then(function (redes) {
      if (cerrado) return;
      formulario(redes);
    }).catch(fallo);

    function formulario(redes) {
      var OTRA = '__otra__', SIN = '__sin__';
      var sel = h('select.campo', redes.map(function (r) { return h('option', { value: r.ssid }, r.ssid + (r.clave === false ? ' (abierta)' : '')); }),
        h('option', { value: OTRA }, 'Otra red…'), h('option', { value: SIN }, 'Sin wifi: por el celu'));
      var otra = h('input.campo', { placeholder: 'El nombre del wifi', autocomplete: 'off', spellcheck: 'false' });
      var clave = h('input.campo', { type: 'password', autocomplete: 'off', placeholder: 'La clave del wifi' });
      var filaOtra = h('div', otra), filaClave = h('div', clave);
      function esconder(el, si) { el.hidden = si; var f = el.closest('.gf-fila'); if (f) f.style.display = si ? 'none' : ''; }   // la fila entera
      function actualizar() {
        esconder(filaOtra, sel.value !== OTRA);
        var r = redes.filter(function (x) { return x.ssid === sel.value; })[0];
        esconder(filaClave, sel.value === SIN || !!(r && r.clave === false));
      }
      sel.addEventListener('change', actualizar);
      var btn = h('button.btn.primario', { type: 'button', onclick: function () {
        var ssid = sel.value === SIN ? '' : sel.value === OTRA ? otra.value.trim() : sel.value;
        if (sel.value === OTRA && !ssid) { otra.focus(); return; }
        btn.disabled = true; err.textContent = '';
        configurar(ssid, filaClave.hidden ? '' : clave.value).catch(function (e) { btn.disabled = false; fallo(e); });
      } }, 'Conectar');
      App.add(App.vaciar(cuerpo),
        App.grupoForm([['Wifi', sel], ['Nombre', filaOtra], ['Clave', filaClave]],
          'El charm se conecta a este wifi para hablar con la oficina. Sin wifi, usa este celu cuando tenga la oficina abierta en Ajustes › Dispositivos › Puente.'));
      App.add(hj.pie, App.boton.principal(btn));
      actualizar();
    }

    function configurar(ssid, clave) {
      paso('Conectando', ssid ? 'El charm se está conectando a «' + ssid + '» y buscando la oficina.' : 'El charm va a usar este celu para llegar a la oficina.');
      return App.api.post('/api/dispositivos/codigo', { tipo: 'charm', base: location.origin }).then(function (r) {
        // por si el charm no llega a la oficina desde su wifi: el canje (y después todo) puede ir por este celu
        puente = Puente(con);
        return puente.iniciar().then(function () {
          con.car[ESTADO].addEventListener('characteristicvaluechanged', function (ev) {
            var e = {}; try { e = JSON.parse(decodificar.decode(ev.target.value)); } catch (x) { return; }
            if (e.paso === 'listo') listo(e, ssid);
            else if (e.paso === 'error') { paso('No se pudo', e.error || 'Algo falló en el charm.'); }
          });
          return con.car[ESTADO].startNotifications();
        }).then(function () {
          var bases = (r.bases && r.bases.length ? r.bases : [location.origin]);
          var cfg = JSON.stringify({ ssid: ssid, clave: clave, bases: bases, codigo: r.codigo });
          return con.car[CONFIG].writeValueWithResponse(codificar.encode(cfg));
        });
      });
    }

    function listo(e, ssid) {
      App.vaciar(hj.pie);
      // soloCelu: se sumó por el puente porque desde el wifi no llega a ninguna dirección de la oficina (lo común: la de Tailscale,
      // que el charm no ve si la oficina no está publicada)
      var nota = e.soloCelu
        ? ' Ojo: desde el wifi «' + ssid + '» no llega a la oficina' + (/\.ts\.net(:\d+)?(\/|$)/i.test(e.base || '') ? ' (la dirección es de Tailscale y el charm no está en Tailscale)' : '') +
          ', así que va a andar solo con el puente abierto en este celu. Para que ande por wifi, publicá la oficina en internet con Tailscale Funnel (en la compu de la oficina, «tailscale funnel»; en el panel de Docker, el acceso «Desde internet (Funnel)»).'
        : ssid ? '' : ' Para usarlo sin wifi, dejá abierta la oficina en Ajustes › Dispositivos › Puente.';
      paso('Listo', 'El charm ya habla con ' + (e.nombre || 'la secretaría') + '. Mantené el botón del costado y hablale.' + nota);
      App.add(hj.pie, App.boton.listo(hj));
      if (puente) puente.parar();
      if (alTerminar) alTerminar();
    }
  }

  /* ---------------- el puente, en su pantalla ---------------- */
  function abrirPuente(hjPadre) {
    if (!disponible()) { App.aviso(NO_HAY, true); return; }
    var con = null, puente = null, candado = null, cerrado = false;
    var hj = App.empujar(hjPadre, { titulo: 'Puente para el charm', ancho: 480, alCerrar: function () {
      cerrado = true; if (puente) puente.parar(); desconectar(con); if (candado) candado.release().catch(function () {});
    } });
    var estado = h('p.ayuda'), cuenta = h('p.ayuda'), err = h('div.error-txt');
    App.add(hj.cuerpo, h('div.aj-grupo', h('b', 'Con esta pantalla abierta, el charm usa el celu cuando no tiene wifi.'), estado, cuenta), err);
    function poner(t) { estado.textContent = t; }
    var pedidos = 0;
    function contar() { pedidos++; cuenta.textContent = pedidos === 1 ? 'Pasó 1 pedido.' : 'Pasaron ' + pedidos + ' pedidos.'; }
    // con la pantalla apagada el charm se duerme del todo (y corta) y cada 15 minutos se despierta a buscar el celu: se reconecta solo
    function reconectar() {
      if (cerrado || (con && con.dev.gatt.connected)) return;
      conectarA(con.dev).then(function (c) {
        if (cerrado) { desconectar(c); return; }
        con = c; puente = Puente(con, contar);
        return puente.iniciar().then(function () { poner('Conectado. Dejá la pantalla prendida y la oficina abierta acá mientras lo usás.'); });
      }).catch(function () { if (!cerrado) setTimeout(reconectar, 3000); });
    }
    poner('Elegí el charm en la lista del navegador.');
    conectar().then(function (c) {
      con = c;
      c.dev.addEventListener('gattserverdisconnected', function () {
        if (cerrado) return;
        if (puente) puente.parar();
        poner('Esperando al charm (se durmió o quedó lejos): se vuelve a conectar solo.');
        setTimeout(reconectar, 1000);
      });
      return leerJson(c.car[INFO]);
    }).then(function (info) {
      if (!info.vinculado) { poner('Este charm todavía no está sumado a la oficina: usá «Sumar charm».'); return; }
      puente = Puente(con, contar);
      return puente.iniciar().then(pantallaPrendida).then(function (l) {
        candado = l;
        poner('Conectado. Dejá la pantalla prendida y la oficina abierta acá mientras lo usás.');
      });
    }).catch(function (e) {
      if (cerrado) return;
      err.textContent = e && e.name === 'NotFoundError' ? 'No elegiste ningún charm.' : (e && e.message) || String(e);
    });
  }

  /* ---------------- el firmware para actualizar por wifi ---------------- */
  function subirFirmware(alTerminar) {
    var inp = h('input', { type: 'file', accept: '.bin,application/octet-stream' });
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      fetch('/api/charm-firmware', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: f }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) throw new Error(d.error || 'Error ' + r.status);
          App.guardado('Listo: los charms van a ofrecer la versión ' + d.version + '.');
          if (alTerminar) alTerminar();
        });
      }).catch(function (e) { App.aviso(e.message || String(e), true); });
    });
    inp.click();
  }

  return { disponible: disponible, sumar: sumar, abrirPuente: abrirPuente, subirFirmware: subirFirmware, permitida: permitida };
})();
