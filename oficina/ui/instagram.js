/* Ajustes › Conectores › Instagram (backend/src/instagram.ts): conectar Apify para que los agentes lean cuentas públicas de
   Instagram y desarmen sus reels. Todo en un solo lugar: la clave de Apify se pega acá (se guarda cifrada, ningún agente la
   ve), el tope de gasto por día, si se pueden desarmar reels (ffmpeg y el transcriptor) y quién la usa. Qué agente lee
   Instagram se decide en su ficha (Permisos › Conectores de la oficina). API: GET/PUT /api/instagram, POST /api/instagram/probar,
   DELETE /api/instagram/clave. */
(function () {
  var h = App.h;
  var api = function () { return App.api; };
  var enlace = function (url, texto) { return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, texto); };

  function pintar(crear) {
    var vivo = true, datos = null, cambiandoClave = false, mensaje = '';
    var A = App.Ajustes;
    var hj = crear({ titulo: 'Instagram', ancho: 680, alCerrar: function () { vivo = false; } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Mirando la conexión con Apify…'));

    function poner(r) { if (!vivo) return; datos = r; if (r.mensaje) mensaje = r.mensaje; err.textContent = ''; dibujar(); }
    function cargar() { return api().get('/api/instagram').then(poner).catch(function (e) { if (vivo) err.textContent = e.message; }); }
    cargar();

    function dibujar() {
      App.vaciar(cont);
      App.add(cont, conexion(), formulario(), seccionGasto(), seccionReels(), seccionAgentes());
    }

    /* ---- la conexión: una fila con el estado, una acción a la vista y lo demás en «⋯» ---- */
    function probar(b) {
      if (b) b.disabled = true;
      api().post('/api/instagram/probar', {}).then(function (r) { mensaje = r.mensaje || ''; poner(r); if (r.estado === 'valido') App.guardado(mensaje || 'Apify anda.'); })
        .catch(function (e) { err.textContent = e.message; if (b) b.disabled = false; });
    }
    function cambiar() { cambiandoClave = true; dibujar(); }
    /* borrar la clave no se puede deshacer (hay que volver a pegarla): se confirma */
    function borrar() {
      App.confirmar('¿Borrar la clave de Apify?', 'Los agentes dejan de poder leer Instagram hasta que pegues otra. La clave sigue en tu cuenta de Apify.', 'Borrar', true).then(function (si) {
        if (!si) return;
        api().del('/api/instagram/clave').then(function (r) { mensaje = ''; poner(r); App.guardado('Se borró la clave de Apify.'); }).catch(App.fallo);
      });
    }
    function conexion() {
      var AYUDA = 'Tus agentes pueden leer cuentas públicas de Instagram (la tuya o las que quieras mirar): publicaciones, likes, comentarios y reproducciones de los reels, y desarmar reels para entender por qué uno funcionó más que otro. Instagram no deja leer sin una cuenta, así que lo hace Apify, un servicio que lee por vos y cobra por uso: leer una cuenta con 12 publicaciones sale unos 3,5 centavos de dólar.';
      if (!datos.configurada) {
        return h('div.aj-grupo', App.caja(A.conexion({ icono: 'camara', tono: 'error', titulo: 'Instagram', sub: 'Lee cuentas públicas con Apify', estado: 'sin' })), h('div.ayuda', AYUDA));
      }
      var guardada = datos.cifrada ? 'Clave guardada y cifrada en tu compu' : 'Clave guardada en tu compu';
      var op = { icono: 'camara', tono: 'error', titulo: datos.usuario ? 'Apify · ' + datos.usuario : 'Apify', sub: mensaje || guardada };
      var bProbar = A.boton('Probar', function () { probar(bProbar); });
      var itProbar = { texto: 'Probar', icono: 'recargar', accion: function () { probar(null); } };
      var itCambiar = { texto: 'Cambiar la clave', icono: 'llave', accion: cambiar };
      var itBorrar = { texto: 'Borrar la clave', icono: 'papelera', peligro: true, accion: borrar };
      if (!datos.legible) { op.estado = 'error'; op.textoEstado = 'No se puede leer'; op.sub = 'La clave guardada no se puede leer en esta compu'; op.principal = A.boton('Cambiar', cambiar, true); op.mas = [itBorrar]; }
      else if (datos.estado === 'invalido') { op.estado = 'error'; op.textoEstado = 'Clave rechazada'; op.principal = A.boton('Cambiar', cambiar, true); op.mas = [itProbar, '-', itBorrar]; }
      else if (datos.estado === 'valido') { op.estado = 'conectado'; op.mas = [itProbar, itCambiar, '-', itBorrar]; }
      else { op.estado = 'sin'; op.textoEstado = 'Sin probar'; op.principal = bProbar; op.mas = [itCambiar, '-', itBorrar]; }
      return h('div.aj-grupo', App.caja(A.conexion(op)),
        datos.estado === 'invalido' ? App.avisoCaja('error', ['Apify rechazó la clave. Puede que la hayas borrado o regenerado: copiá la nueva de ', enlace('https://console.apify.com/settings/integrations', 'Settings › API & Integrations'), ' y tocá «Cambiar».']) : null,
        h('div.ayuda', 'Los agentes leen cuentas públicas de Instagram y desarman reels por Apify, que cobra por uso (unos 3,5 centavos de dólar por una cuenta con 12 publicaciones).'));
    }

    /* ---- pegar la clave: los pasos y el campo (si falta o se está cambiando) ---- */
    function formulario() {
      if (datos.configurada && !cambiandoClave) return null;
      var campo = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: 'apify_api_…', 'aria-label': 'Clave de Apify' });
      var conectar = h('button.btn.primario', { type: 'submit' }, 'Conectar');
      var form = h('form.aj-form-clave', { onsubmit: function (ev) {
        ev.preventDefault();
        var v = campo.value.trim();
        if (!v) { campo.focus(); return; }
        conectar.disabled = true; conectar.textContent = 'Probando…';
        api().put('/api/instagram', { clave: v }).then(function (r) { cambiandoClave = false; mensaje = ''; poner(r); App.guardado(r.mensaje || 'Apify conectado.'); })
          .catch(function (e) { err.textContent = e.message; conectar.disabled = false; conectar.textContent = 'Conectar'; });
      } }, campo, cambiandoClave ? h('button.btn', { type: 'button', onclick: function () { cambiandoClave = false; dibujar(); } }, 'Cancelar') : null, conectar);
      var pasos = h('ol.aj-pasos',
        h('li', 'Creá una cuenta gratis en ', enlace('https://console.apify.com/sign-up', 'apify.com'), ' (el plan gratis trae crédito para probar).'),
        h('li', 'Copiá tu clave en ', enlace('https://console.apify.com/settings/integrations', 'Settings › API & Integrations'), ' (Personal API token).'),
        h('li', 'Pegala acá: la pruebo y queda guardada en tu compu, cifrada. Ningún agente la ve.'));
      setTimeout(function () { if (cambiandoClave) campo.focus(); }, 0);
      return App.seccion(cambiandoClave ? 'Cambiar la clave de Apify' : 'Conectar Apify', h('div.aj-grupo', pasos, form));
    }

    /* ---- cuánto se puede gastar por día ---- */
    function seccionGasto() {
      var tope = h('input.campo.aj-numero', { type: 'number', min: '0.1', max: '20', step: '0.1', value: String(datos.topeDiarioUsd), 'aria-label': 'Tope por día en dólares' });
      tope.addEventListener('change', function () {
        var v = Number(tope.value), antes = datos.topeDiarioUsd;
        api().put('/api/instagram', { topeDiarioUsd: v }).then(function (r) {
          poner(r);
          App.guardado('Tope diario: USD ' + r.topeDiarioUsd + '.', function () { api().put('/api/instagram', { topeDiarioUsd: antes }).then(poner).catch(App.fallo); });
        }).catch(function (e) { err.textContent = e.message; tope.value = String(datos.topeDiarioUsd); });
      });
      var hoy = Number(datos.gastoHoyUsd || 0);
      return A.grupo('Gasto', [
        App.ajuste('Tope por día (USD)', 'Si una lectura lo pasaría, no se hace y el agente te avisa', tope),
        App.ajuste('Gastado hoy', 'Estimado por la oficina. Lo real está en console.apify.com › Billing', h('span.aj-valor', 'USD ' + hoy.toFixed(3)))],
        'Lo leído se guarda unas horas: si un agente vuelve a pedir la misma cuenta, no se paga de nuevo.');
    }

    /* ---- lo que hace falta para desarmar reels ---- */
    function seccionReels() {
      var ff = App.fila({ marca: 'camara', titulo: 'Imágenes de los reels', sub: datos.ffmpeg ? 'ffmpeg está instalado: se sacan imágenes del arranque y de todo el reel' : 'Hace falta ffmpeg',
        estado: datos.ffmpeg ? App.estado('listo') : App.estado('te_espera', { texto: 'Falta ffmpeg' }) });
      var tr = App.fila({ marca: 'charla', titulo: 'Lo que se dice', sub: datos.transcriptor ? 'Se transcribe en tu compu, con el mismo Whisper que las notas de voz' : 'Sin transcriptor: los reels se desarman sin lo que se dice',
        estado: datos.transcriptor ? App.estado('listo') : App.estado('No disponible') });
      return A.lista('Para desarmar reels', [ff, tr],
        datos.ffmpeg ? null : 'Para ver los reels hace falta ffmpeg. En Mac: brew install ffmpeg. En Windows: winget install Gyan.FFmpeg. Después volvé a abrir esta pantalla.');
    }

    /* ---- quién la usa ---- */
    function seccionAgentes() {
      var ags = datos.agentes || [];
      var donde = 'Se cambia en la ficha de cada agente: Permisos › Conectores de la oficina.';
      if (!ags.length) return App.seccion('Quién lo usa', h('div.ayuda', 'Todavía ningún agente lee Instagram. ' + donde));
      return A.lista('Quién lo usa', ags.map(function (a) {
        var ag = App.agente ? App.agente(a.id) : null;
        return App.fila({ marca: ag || 'personas', titulo: a.nombre, sub: 'Puede leer Instagram', alTocar: App.Agente && App.Agente.abrir ? function () { App.Agente.abrir(a.id); } : null });
      }), donde, { cuenta: String(ags.length) });
    }
  }

  App.Instagram = { pintar: pintar };
})();
