/* Ajustes › Redes › Instagram (backend/src/instagram.ts): conectar Apify para que los agentes lean cuentas públicas de
   Instagram y desarmen sus reels. Todo en un solo lugar: la clave de Apify se pega acá (se guarda cifrada, ningún agente la
   ve), el tope de gasto por día, si se pueden desarmar reels (ffmpeg y el transcriptor) y quién la usa. Qué agente lee
   Instagram se decide en su ficha («Leer Instagram»). API: GET/PUT /api/instagram, POST /api/instagram/probar,
   DELETE /api/instagram/clave. */
(function () {
  var h = App.h;
  var api = function () { return App.api; };
  var enlace = function (url, texto) { return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, texto); };

  function pintar(crear) {
    var vivo = true, datos = null, cambiandoClave = false, mensaje = '';
    var hj = crear({ titulo: 'Instagram', ancho: 680, alCerrar: function () { vivo = false; } });
    var cont = h('div'), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    if (!hj.enVentana) App.add(hj.pie, App.boton.listo(hj));
    App.add(cont, App.cargando('Mirando la conexión con Apify…'));

    function poner(r) { if (!vivo) return; datos = r; if (r.mensaje) mensaje = r.mensaje; err.textContent = ''; dibujar(); }
    function cargar() { return api().get('/api/instagram').then(poner).catch(function (e) { if (vivo) err.textContent = e.message; }); }
    cargar();

    function dibujar() {
      App.vaciar(cont);
      App.add(cont, h('div.ayuda', { style: { marginTop: 0, marginBottom: '12px' } },
        'Tus agentes pueden leer cuentas públicas de Instagram (la tuya o las que quieras mirar): publicaciones, likes, comentarios y reproducciones de los reels, y desarmar reels para entender por qué uno funcionó más que otro. ',
        'Instagram no deja leer sin una cuenta, así que lo hace Apify, un servicio que lee por vos y cobra por uso: leer una cuenta con 12 publicaciones sale unos 3,5 centavos de dólar.'));
      App.add(cont, seccionApify(), seccionGasto(), seccionReels(), seccionAgentes());
    }

    /* ---- la cuenta de Apify: pasos si falta, estado si está ---- */
    function seccionApify() {
      if (!datos.configurada || cambiandoClave) {
        var campo = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: 'apify_api_…', style: { flex: 1 } });
        var conectar = h('button.btn.primario', { type: 'submit' }, 'Conectar');
        var form = h('form', { style: { display: 'flex', gap: '8px', marginTop: '10px' }, onsubmit: function (ev) {
          ev.preventDefault();
          var v = campo.value.trim();
          if (!v) { campo.focus(); return; }
          conectar.disabled = true; conectar.textContent = 'Probando…';
          api().put('/api/instagram', { clave: v }).then(function (r) { cambiandoClave = false; mensaje = ''; poner(r); App.guardado(r.mensaje || 'Apify conectado.'); })
            .catch(function (e) { err.textContent = e.message; conectar.disabled = false; conectar.textContent = 'Conectar'; });
        } }, campo, conectar, cambiandoClave ? h('button.btn', { type: 'button', onclick: function () { cambiandoClave = false; dibujar(); } }, 'Cancelar') : null);
        var pasos = h('ol.ig-pasos', { style: { margin: '0', paddingLeft: '20px', lineHeight: '1.7' } },
          h('li', 'Creá una cuenta gratis en ', enlace('https://console.apify.com/sign-up', 'apify.com'), ' (el plan gratis trae crédito para probar).'),
          h('li', 'Copiá tu clave en ', enlace('https://console.apify.com/settings/integrations', 'Settings › API & Integrations'), ' (Personal API token).'),
          h('li', 'Pegala acá: la pruebo y queda guardada en tu compu, cifrada. Ningún agente la ve.'));
        setTimeout(function () { if (cambiandoClave) campo.focus(); }, 0);
        return App.seccion(cambiandoClave ? 'Cambiar la clave de Apify' : 'Conectar Apify', [pasos, form]);
      }
      var estado = !datos.legible ? h('span.insignia.error', 'No se puede leer')
        : datos.estado === 'invalido' ? h('span.insignia.error', '● Clave rechazada')
        : datos.estado === 'valido' ? h('span.insignia.ok', '● Conectado') : h('span.insignia', 'Sin probar');
      var probar = h('button.btn.chico', { onclick: function () {
        probar.disabled = true;
        api().post('/api/instagram/probar', {}).then(function (r) { mensaje = r.mensaje || ''; poner(r); }).catch(function (e) { err.textContent = e.message; probar.disabled = false; });
      } }, 'Probar');
      var cambiar = h('button.btn.chico', { onclick: function () { cambiandoClave = true; dibujar(); } }, 'Cambiar clave');
      var quitar = h('button.btn.chico.fantasma', { onclick: function () {
        if (!window.confirm('¿Quitar la clave de Apify? Los agentes dejan de poder leer Instagram hasta que pegues otra.')) return;
        api().del('/api/instagram/clave').then(function (r) { mensaje = ''; poner(r); }).catch(App.fallo);
      } }, 'Quitar');
      var filas = [App.renglon({ titulo: datos.usuario ? 'Apify · ' + datos.usuario : 'Apify', sub: mensaje || (datos.cifrada ? 'Clave guardada y cifrada en tu compu.' : 'Clave guardada en tu compu.'),
        control: h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' } }, estado, probar, cambiar, quitar) })];
      if (datos.estado === 'invalido') filas.push(h('div.modo-aviso', 'Apify rechazó la clave. Puede que la hayas borrado o regenerado: copiá la nueva de ', enlace('https://console.apify.com/settings/integrations', 'Settings › API & Integrations'), ' y tocá «Cambiar clave».'));
      return App.seccion('Cuenta de Apify', filas);
    }

    /* ---- cuánto se puede gastar por día ---- */
    function seccionGasto() {
      var tope = h('input.campo', { type: 'number', min: '0.1', max: '20', step: '0.1', value: String(datos.topeDiarioUsd), style: { width: '90px' } });
      tope.addEventListener('change', function () {
        var v = Number(tope.value);
        api().put('/api/instagram', { topeDiarioUsd: v }).then(function (r) { poner(r); App.guardado('Tope diario: USD ' + r.topeDiarioUsd + '.'); })
          .catch(function (e) { err.textContent = e.message; tope.value = String(datos.topeDiarioUsd); });
      });
      var hoy = Number(datos.gastoHoyUsd || 0);
      return App.seccion('Gasto', [
        App.renglon({ titulo: 'Tope por día (USD)', sub: 'Si una lectura lo pasaría, no se hace y el agente te avisa.', control: tope }),
        App.renglon({ titulo: 'Gastado hoy', sub: 'Estimado por la oficina. Lo real está en console.apify.com › Billing.', control: h('span', 'USD ' + hoy.toFixed(3)) }),
      ], { ayuda: 'Lo leído se guarda unas horas: si un agente vuelve a pedir la misma cuenta, no se paga de nuevo.' });
    }

    /* ---- lo que hace falta para desarmar reels ---- */
    function seccionReels() {
      var ff = datos.ffmpeg
        ? App.renglon({ titulo: 'Imágenes de los reels', sub: 'ffmpeg está instalado: se sacan imágenes del arranque y de todo el reel.', control: h('span.insignia.ok', '● Listo') })
        : App.renglon({ titulo: 'Imágenes de los reels', control: h('span.insignia.aviso', 'Falta ffmpeg'),
          sub: 'Para ver los reels hace falta ffmpeg. En Mac: brew install ffmpeg. En Windows: winget install Gyan.FFmpeg. Después volvé a abrir esta pantalla.' });
      var tr = datos.transcriptor
        ? App.renglon({ titulo: 'Lo que se dice', sub: 'Se transcribe en tu compu, con el mismo Whisper que las notas de voz.', control: h('span.insignia.ok', '● Listo') })
        : App.renglon({ titulo: 'Lo que se dice', sub: 'Sin transcriptor en esta instalación: los reels se desarman sin lo que se dice.', control: h('span.insignia', 'No disponible') });
      return App.seccion('Para desarmar reels', [ff, tr]);
    }

    /* ---- quién la usa ---- */
    function seccionAgentes() {
      var ags = datos.agentes || [];
      var hijos = ags.length
        ? ags.map(function (a) { return App.renglon({ titulo: a.nombre, sub: 'Puede leer Instagram', alTocar: App.Agente && App.Agente.abrir ? function () { App.Agente.abrir(a.id); } : null }); })
        : [h('div.ayuda', { style: { marginTop: 0 } }, 'Todavía ningún agente lee Instagram. Se prende en la ficha de cada uno: Permisos › En la oficina › «Leer Instagram».')];
      return App.seccion('Quién lo usa', hijos, ags.length ? { cuenta: String(ags.length), ayuda: 'Se cambia en la ficha de cada agente: Permisos › En la oficina › «Leer Instagram».' } : {});
    }
  }

  App.Instagram = { pintar: pintar };
})();
