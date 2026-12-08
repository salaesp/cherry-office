/* Iniciar sesión en Claude desde la web: la oficina en Docker (sin terminal ni navegador propio) y la que se abre desde el celular o
   un navegador de otra máquina (la terminal del servidor no está a mano).
   El servidor corre `claude auth login` (backend/src/login-claude.ts): acá se abre la página de Claude, la persona aprueba con
   su cuenta y pega el código que le muestran. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var L = App.LoginClaude = {};

  /* Falta iniciar sesión: el servidor lo permite (`login_web`), Claude Code está instalado y no se usa OpenCode.
     En la ventana de la app de escritorio con la oficina en esa compu no pasa nada de esto: el inicio de sesión es el de siempre. */
  L.falta = function (st) {
    return !!(st && st.login_web === true && st.claude && st.auth === false && !(st.motor && st.motor.tipo === 'opencode') && !(window.oficinaApp && !window.oficinaApp.remoto));
  };

  L.aviso = function () {
    return App.avisoCaja('aviso', 'Claude todavía no tiene la sesión iniciada: los agentes no van a responder hasta entonces.',
      { acciones: [h('button.btn.chico', { type: 'button', onclick: function () { L.abrir(); } }, 'Iniciar sesión')] });
  };

  L.abrir = function () {
    var hj = App.hoja({ titulo: App.movil ? 'Iniciar sesión' : 'Iniciar sesión en Claude', ancho: 520, modal: true });
    var cuerpo = hj.cuerpo, pestana = null, sondeo = null, muerta = false;
    function parar() { if (sondeo) { clearTimeout(sondeo); sondeo = null; } }
    function cerrar() { muerta = true; parar(); hj.cerrar(); }
    function pie(botones) { App.vaciar(hj.pie); botones.forEach(function (b) { hj.pie.appendChild(b); }); }
    function vista() { App.vaciar(cuerpo); for (var i = 0; i < arguments.length; i++) if (arguments[i]) cuerpo.appendChild(arguments[i]); }
    function ahoraNo() { return h('button.btn.hoja-cancelar', { type: 'button', onclick: function () { api.del('/api/claude/login').catch(function () {}); cerrar(); } }, 'Ahora no'); }

    function inicio(error) {
      vista(h('p', 'Los agentes trabajan con Claude, así que hace falta iniciar sesión con tu cuenta de Claude. Se hace una sola vez.'),
        error ? App.avisoCaja('error', error) : null);
      var b = h('button.btn.primario.hoja-principal', { type: 'button', onclick: empezar }, 'Iniciar sesión con Claude');
      pie([ahoraNo(), b]);
    }

    function empezar() {
      /* la pestaña se abre ya, dentro del clic (después de una espera el navegador la bloquea); cuando llega la URL se la cargamos.
         En el celular no: una pestaña en blanco tapa la hoja (y en la app de Android puede no dejarse cargar después); ahí se abre
         con el botón «Abrir Claude» cuando ya está la URL. */
      if (!App.movil) { try { pestana = window.open('', '_blank'); } catch (e) { pestana = null; } }
      vista(h('p', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span.giro'), 'Preparando el inicio de sesión…'));
      pie([ahoraNo()]);
      api.post('/api/claude/login').then(seguir).catch(function (e) { cerrarPestana(); inicio(e.message); });
    }
    function cerrarPestana() { try { if (pestana) pestana.close(); } catch (e) {} pestana = null; }

    var vistaFase = null;
    function seguir(e) {
      if (muerta) return;
      if (e.fase === 'ok') return listo();
      if (e.fase === 'error') { cerrarPestana(); return inicio(e.error); }
      if (e.fase === 'inactivo') return inicio();
      if (e.fase === 'esperando_codigo' && vistaFase !== 'codigo') { vistaFase = 'codigo'; pedirCodigo(e.url); }
      if (e.fase === 'verificando' && vistaFase !== 'verificando') {
        vistaFase = 'verificando';
        vista(h('p', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span.giro'), 'Verificando…'));
        pie([]);
      }
      parar();
      sondeo = setTimeout(function () { api.get('/api/claude/login').then(seguir).catch(function () { parar(); sondeo = setTimeout(function () { api.get('/api/claude/login').then(seguir); }, 2000); }); }, 700);
    }

    function pedirCodigo(url) {
      if (pestana) { try { pestana.location.href = url; } catch (e) { pestana = null; } }
      var campo = h('input.campo', { placeholder: 'Pegá acá el código', autocomplete: 'off', spellcheck: false, autofocus: true });
      var err = h('div.error-txt'), enviado = false;
      function enviar() {
        var c = campo.value.trim();
        if (enviado || !c) return;
        if (/\s/.test(c) || c.length < 6) { err.textContent = 'Pegá el código tal cual, sin espacios.'; return; }
        enviado = true; err.textContent = ''; campo.disabled = true;
        api.post('/api/claude/login/codigo', { codigo: c }).then(seguir).catch(function (e2) { enviado = false; campo.disabled = false; err.textContent = e2.message; });
      }
      campo.addEventListener('paste', function () { setTimeout(enviar, 50); });
      campo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') enviar(); });
      if (App.movil) return pedirCodigoCelular(url, campo, err, enviar);
      vista(
        h('div', { style: { lineHeight: '1.7', marginBottom: '12px' } },
          h('div', '1. Se abrió la página de Claude. Si no, ', h('a', { href: url, target: '_blank', rel: 'noopener' }, 'abrila acá'), '.'),
          h('div', '2. Iniciá sesión con tu cuenta y tocá «Autorizar».'),
          h('div', '3. Copiá el código que te muestra y pegalo acá abajo.')),
        h('div.fila-campo', campo), err);
      var b = h('button.btn.primario.hoja-principal', { type: 'button', onclick: enviar }, 'Continuar');
      pie([ahoraNo(), b]);
      setTimeout(function () { campo.focus(); }, 50);
    }

    /* en el celular: primero «Abrir Claude» (abre la página dentro del toque); al volver, el campo y «Continuar» */
    function pedirCodigoCelular(url, campo, err, enviar) {
      vista(
        h('div', { style: { lineHeight: '1.7', marginBottom: '14px' } },
          h('div', '1. Tocá «Abrir Claude» e iniciá sesión con tu cuenta.'),
          h('div', '2. Tocá «Autorizar» y copiá el código que te muestra.'),
          h('div', '3. Volvé a la app y pegalo acá.')),
        h('div.fila-campo', campo), err);
      var continuar = h('button.btn.primario.hoja-principal', { type: 'button', onclick: enviar }, 'Continuar');
      var abrir = h('button.btn.primario.hoja-principal', { type: 'button', onclick: function () {
        try { window.open(url, '_blank', 'noopener'); } catch (e) { location.href = url; return; }
        pie([ahoraNo(), continuar]);
      } }, 'Abrir Claude');
      pie([ahoraNo(), abrir]);
    }

    function listo() {
      parar();
      vista(App.avisoCaja('info', 'Listo, Claude quedó conectado. Abriendo la oficina…'));
      pie([]);
      setTimeout(function () { location.reload(); }, 900);
    }

    /* si ya había un inicio de sesión en marcha (se recargó la página), seguirlo */
    inicio();
    api.get('/api/claude/login').then(function (e) { if (e.fase === 'esperando_codigo' || e.fase === 'verificando') seguir(e); }).catch(function () {});
  };
})();
