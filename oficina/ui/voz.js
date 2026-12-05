/* Ajustes › Voz: «poné la clave acá y activala».
   - Clave de OpenAI: una sola, arriba, para todo lo de voz. Se guarda como el secreto «openai» (Ajustes › Secretos) y no se vuelve
     a mostrar. A un servidor local no se le manda.
   - Transcripción (tus audios → texto, para el micrófono y WhatsApp): en esta compu (Whisper), OpenAI o un servidor local.
   - Conversar con la secretaría («Conversar» en la charla): se elige UNA forma entre tarjetas que dicen qué tiene cada una.
       · Llamada en vivo con GPT-Live: escucha y habla a la vez (voz, cómo habla y modelo); `vivo.motor = live`.
       · Llamada en vivo por turnos: OpenAI Realtime (voz y modelo). La alternativa a GPT-Live; más cara en llamadas largas.
       · Ida y vuelta: tu voz pasa a texto (la transcripción de arriba) y la respuesta se lee con una voz de OpenAI o de un servidor
         local (Kokoro-FastAPI, LocalAI…).
       · Apagado.
     Por dentro son dos ajustes (`vivo` y `habla`): elegir una forma apaga la otra.
   «Probar» prueba lo que está en pantalla, sin guardar. API: GET /api/voz, POST /api/voz/probar, PUT /api/preferencias
   {voz: {transcripcion?, habla?, vivo?}} y, para la clave, /api/secretos. */
window.App = window.App || {};
App.Voz = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var NOMBRE = 'openai';
  var MODELOS_LIVE = { 'gpt-live-1.1': 'gpt-live-1.1' };
  var MODELOS_VIVO = { 'gpt-realtime-2.1': 'Completa, bastante más cara (gpt-realtime-2.1)', 'gpt-realtime-2.1-mini': 'Más barata (gpt-realtime-2.1-mini)' };
  var TRANSCRIPCION = {
    opciones: [{ valor: 'local', titulo: 'En esta compu' }, { valor: 'openai', titulo: 'OpenAI' }, { valor: 'servidor', titulo: 'Servidor local' }],
    nota: { local: 'Gratis y privado: el audio no sale de la compu.', openai: 'Más rápido; los audios se mandan a OpenAI y se paga por uso.',
      servidor: 'Un programa tuyo con la API de OpenAI (whisper.cpp, LM Studio, faster-whisper-server…).' }
  };

  /* El desplegable de voces. Kokoro y otros nombran sus voces «ef_dora»: idioma (e = español) y f/m (mujer/hombre); esas se
     agrupan, con las de español primero. «Otra…» deja escribir el nombre; sin lista (el servidor no la publica), solo el campo.
     Devuelve el elemento con .valor() y .poner(lista). */
  var IDIOMAS = { e: 'Español', p: 'Portugués', a: 'Inglés (EE. UU.)', b: 'Inglés (Reino Unido)', f: 'Francés', i: 'Italiano', h: 'Hindi', j: 'Japonés', z: 'Chino' };
  function nombreVoz(v) {
    var m = /^([a-z])([fm])_(.+)$/.exec(v);
    if (!m) return v.charAt(0).toUpperCase() + v.slice(1);
    return m[3].charAt(0).toUpperCase() + m[3].slice(1).replace(/_/g, ' ') + ' · ' + (m[2] === 'f' ? 'mujer' : 'hombre');
  }
  function selectorVoz(valor, porDefecto) {
    var OTRA = '\u0000otra';
    var sel = h('select.campo');
    var libre = h('input.campo.oculto', { value: valor || '', placeholder: 'el nombre de la voz', spellcheck: 'false', autocomplete: 'off', maxlength: 60 });
    var el = h('div.voz-elegir', sel, libre);
    sel.addEventListener('change', function () { libre.classList.toggle('oculto', sel.value !== OTRA); if (sel.value === OTRA) libre.focus(); });
    el.valor = function () { return sel.value === OTRA || sel.classList.contains('oculto') ? libre.value.trim() : sel.value; };
    el.poner = function (lista) {
      var actual = el.valor() || valor || '';
      App.vaciar(sel);
      if (!lista || !lista.length) { sel.classList.add('oculto'); libre.classList.remove('oculto'); libre.value = actual; return; }
      sel.classList.remove('oculto');
      var grupos = {};
      lista.forEach(function (v) { var m = /^([a-z])[fm]_/.exec(v); var g = m ? IDIOMAS[m[1]] || 'Otros idiomas' : ''; (grupos[g] = grupos[g] || []).push(v); });
      var orden = Object.keys(grupos).sort(function (x, y) { return (x === 'Español' ? -1 : y === 'Español' ? 1 : x === '' ? -1 : y === '' ? 1 : x.localeCompare(y)); });
      orden.forEach(function (g) {
        var ops = grupos[g].map(function (v) { return h('option', { value: v }, nombreVoz(v) + (v === porDefecto ? ' (recomendada)' : '')); });
        App.add(sel, g ? h('optgroup', { label: g }, ops) : ops);
      });
      sel.appendChild(h('option', { value: OTRA }, 'Otra…'));
      var hay = lista.indexOf(actual) >= 0;
      sel.value = hay ? actual : actual ? OTRA : (porDefecto && lista.indexOf(porDefecto) >= 0 ? porDefecto : lista[0]);
      libre.value = hay ? '' : actual;
      libre.classList.toggle('oculto', sel.value !== OTRA);
    };
    return el;
  }

  /* «Cómo habla»: lo que escribió la persona; vacío, vale el de la app, que se ve en gris de fondo */
  var AYUDA_COMO = 'Acento, tono, idioma. Si lo dejás vacío, usa el de la app (el texto en gris).';
  function campoComo(valor, deFabrica) { return h('textarea.campo', { rows: 3, maxlength: 500, placeholder: deFabrica }, valor || ''); }

  function pintar(crear) {
    var hj = crear({ titulo: 'Voz' });
    var estado = null;
    var cajas = { clave: h('div.aj-bloques'), transcripcion: h('div.aj-bloques'), conversar: h('div.aj-bloques') };
    var forma = null;     // la forma de conversar elegida en pantalla (puede no estar guardada)
    var motorIda = null;  // en el ida y vuelta, OpenAI o servidor elegido en pantalla

    function refrescar() {
      return api().get('/api/voz').then(function (r) { estado = r; forma = null; motorIda = null; dibujarClave(); dibujarTranscripcion(); dibujarConversar(); })
        .catch(function (e) { App.add(App.vaciar(cajas.clave), App.avisoCaja('error', e.message)); });
    }
    function guardar(voz, texto) {
      return api().put('/api/preferencias', { voz: voz }).then(function (r) {
        // que el resto de la app (p. ej. «Conversar») vea el cambio sin recargar
        if (r && r.voz && App.E && App.E.estado) App.E.estado.voz = r.voz;
        if (texto) App.guardado(texto);
        return refrescar();
      });
    }
    function hayClave() {
      return ['transcripcion', 'habla', 'vivo'].some(function (k) { var c = estado[k] && estado[k].clave; return c && c.nombre === NOMBRE && c.hay; });
    }
    function nombreSec() { var s = App.secretaria && App.secretaria(); return s ? s.nombre : 'la secretaría'; }

    /* el resultado de «Probar» o de guardar: una línea chica al lado de los botones (verde si anda, roja si no) */
    function cajaResultado() {
      var el = h('span.voz-resultado');
      el.mostrar = function (tono, texto, op) {
        el.className = 'voz-resultado ' + (op && op.icono === 'ok' ? 'ok' : tono);
        App.add(App.vaciar(el), op && op.giro ? h('span.giro') : null, h('span', texto));
      };
      el.limpiar = function () { el.className = 'voz-resultado'; App.vaciar(el); };
      return el;
    }
    /* «Probar» con lo que está en pantalla; la voz hablada devuelve un saludo que se escucha */
    function botonProbar(cual, resultado, sobre) {
      var b = h('button.btn.chico', { type: 'button', onclick: function () {
        b.disabled = true; resultado.mostrar('info', 'Probando…', { giro: true });
        api().post('/api/voz/probar', Object.assign({ voz: cual }, sobre())).then(function (r) {
          resultado.mostrar(r.ok ? 'info' : 'error', r.mensaje, r.ok ? { icono: 'ok' } : null);
          if (r.ok && r.audio) { try { new Audio('data:' + (r.mime || 'audio/mpeg') + ';base64,' + r.audio).play(); } catch (e) {} }
        }).catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { b.disabled = false; });
      } }, 'Probar');
      return b;
    }
    /* «Probar» una llamada en vivo: la abre de verdad unos segundos con lo que está en pantalla, saluda y se corta sola. El
       micrófono no se usa (va una pista muda). `motor`: 'openai' (Realtime, con clave efímera) o 'live' (GPT-Live, por el backend). */
    function botonProbarLlamada(motor, resultado, sobre) {
      var b = h('button.btn.chico', { type: 'button', onclick: function () {
        if (!hayClave()) { resultado.mostrar('aviso', 'Primero pegá la clave de OpenAI, arriba de todo.'); return; }
        if (!window.RTCPeerConnection) { resultado.mostrar('error', 'Este navegador no puede hacer llamadas.'); return; }
        b.disabled = true; resultado.mostrar('info', 'Llamando…', { giro: true });
        llamadaDePrueba(motor, sobre(), function () { resultado.mostrar('info', 'Escuchá: así suena…', { giro: true }); })
          .then(function () { resultado.mostrar('info', 'Así suena', { icono: 'ok' }); })
          .catch(function (e) { resultado.mostrar('error', (e && e.message) || 'No pude llamar.'); })
          .then(function () { b.disabled = false; });
      } }, 'Probar');
      return b;
    }
    function llamadaDePrueba(motor, prueba, alHablar) {
      var pc = new RTCPeerConnection(), dc = null, ctx = null, sal = new Audio(), cerrado = false;
      sal.autoplay = true;
      pc.ontrack = function (e) { sal.srcObject = e.streams[0]; };
      function cerrar() {
        if (cerrado) return; cerrado = true;
        try { if (motor === 'live' && dc && dc.readyState === 'open') dc.send(JSON.stringify({ type: 'session.close', event_id: 'prueba_cerrar' })); } catch (e) {}
        setTimeout(function () { try { pc.close(); } catch (e) {} try { sal.pause(); sal.srcObject = null; } catch (e) {} try { if (ctx) ctx.close(); } catch (e) {} }, 400);
      }
      return new Promise(function (ok, mal) {
        var hablo = false, fin = null;
        var tope = setTimeout(function () { cerrar(); if (hablo) ok(); else mal(new Error('Conectó, pero no llegó a hablar. Probá de nuevo.')); }, 25000);
        function listo() { clearTimeout(tope); clearTimeout(fin); cerrar(); ok(); }
        function falla(e) { clearTimeout(tope); clearTimeout(fin); cerrar(); mal(e); }
        function habla() { if (!hablo) { hablo = true; alHablar(); } }
        try {
          // una pista de audio muda: la llamada necesita una, pero la prueba no escucha
          ctx = new (window.AudioContext || window.webkitAudioContext)();
          var mudo = ctx.createMediaStreamDestination().stream;
          pc.addTrack(mudo.getAudioTracks()[0], mudo);
        } catch (e) { falla(new Error('Este navegador no puede armar la llamada de prueba.')); return; }
        dc = pc.createDataChannel('oai-events');
        dc.onmessage = function (m) {
          var ev; try { ev = JSON.parse(m.data); } catch (x) { return; }
          if (ev.type === 'error') { falla(new Error((ev.error && ev.error.message) || 'OpenAI devolvió un error.')); return; }
          if (motor === 'openai') {
            if (ev.type === 'output_audio_buffer.started') habla();
            if (ev.type === 'output_audio_buffer.stopped') listo();
          } else if (ev.type === 'session.output_transcript.delta') {
            // GPT-Live no avisa cuándo termina de hablar: 2,5 s sin texto nuevo
            habla(); clearTimeout(fin); fin = setTimeout(listo, 2500);
          } else if (ev.type === 'session.closed') { if (hablo) listo(); else falla(new Error('OpenAI cortó la llamada antes de hablar.')); }
        };
        if (motor === 'openai') dc.onopen = function () { dc.send(JSON.stringify({ type: 'response.create', response: { instructions: 'Saludá ahora en una sola frase corta, y decí que así vas a sonar en las llamadas.' } })); };
        pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).then(function () {
          if (motor === 'openai') {
            return api().post('/api/voz/vivo', { prueba: prueba }).then(function (r) {
              return fetch('https://api.openai.com/v1/realtime/calls', { method: 'POST', body: pc.localDescription.sdp, headers: { Authorization: 'Bearer ' + r.clave, 'Content-Type': 'application/sdp' } });
            }).then(function (res) {
              if (!res.ok) throw new Error('OpenAI no aceptó la conexión (' + res.status + ').');
              return res.text();
            });
          }
          // GPT-Live quiere la oferta completa (con los candidatos): hasta 4 s
          return new Promise(function (sigue) {
            if (pc.iceGatheringState === 'complete') { sigue(); return; }
            var t = setTimeout(sigue, 4000);
            pc.addEventListener('icegatheringstatechange', function () { if (pc.iceGatheringState === 'complete') { clearTimeout(t); sigue(); } });
          }).then(function () { return api().post('/api/voz/live', { prueba: prueba, sdp: pc.localDescription.sdp }); }).then(function (r) { return r.sdp; });
        }).then(function (sdp) { if (!cerrado) return pc.setRemoteDescription({ type: 'answer', sdp: sdp }); }).catch(falla);
      });
    }
    /* un botón primario que, si hace falta la clave y no está, lo dice en vez de guardar */
    function botonGuardar(texto, resultado, conClave, hacer) {
      var b = h('button.btn.primario.chico', { type: 'button', onclick: function () {
        if (conClave && !hayClave()) { resultado.mostrar('aviso', 'Primero pegá la clave de OpenAI, arriba de todo.'); return; }
        resultado.limpiar(); b.disabled = true;
        hacer().catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { b.disabled = false; });
      } }, texto);
      return b;
    }
    function acciones() { return h('div.acciones.voz-acciones', Array.prototype.slice.call(arguments)); }

    /* ---- la clave de OpenAI, una sola ---- */
    function dibujarClave() {
      var hay = hayClave(), resultado = cajaResultado();
      var clave = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false',
        placeholder: hay ? 'Ya está guardada (pegá otra para cambiarla)' : 'Pegá tu clave de OpenAI (sk-…)' });
      var probar = h('button.btn.chico', { type: 'button', onclick: function () {
        var v = clave.value.trim();
        if (!v && !hay) { resultado.mostrar('aviso', 'Pegá la clave primero.'); return; }
        probar.disabled = true; resultado.mostrar('info', 'Probando…', { giro: true });
        (v ? api().post('/api/secretos/probar', { servicio: 'openai', campos: { token: v } }) : api().post('/api/secretos/' + NOMBRE + '/probar', {}))
          .then(function (r) { resultado.mostrar(r.ok ? 'info' : 'error', r.ok ? 'La clave anda bien' : r.mensaje, r.ok ? { icono: 'ok' } : null); })
          .catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { probar.disabled = false; });
      } }, 'Probar');
      var guardarB = h('button.btn.primario.chico', { type: 'button', onclick: function () {
        var v = clave.value.trim();
        if (!v) { resultado.mostrar('aviso', hay ? 'Para cambiarla, pegá la nueva.' : 'Pegá la clave primero.'); return; }
        guardarB.disabled = true; resultado.limpiar();
        (hay ? api().put('/api/secretos/' + NOMBRE, { campos: { token: v } }) : api().post('/api/secretos', { nombre: NOMBRE, servicio: 'openai', campos: { token: v } }))
          .then(function () { App.guardado('Clave de OpenAI guardada.'); return refrescar(); })
          .catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { guardarB.disabled = false; });
      } }, 'Guardar');
      var titulo = [h('span.gf-tit', 'Clave de OpenAI', hay ? h('span.voz-chip', 'guardada') : null),
        h('div.ayuda.antes', 'Una sola para todo lo de voz. Se guarda cifrada en Ajustes › Secretos y no se vuelve a mostrar.')];
      App.add(App.vaciar(cajas.clave), App.grupoForm([[titulo, [clave, acciones(resultado, probar, guardarB)], { ancho: true }]]));
    }

    /* ---- la transcripción ---- */
    /* «Probá cómo te entiende»: graba unos segundos del micrófono y muestra lo que entendió, con lo guardado */
    function botonEscuchar(resultado) {
      var SEG = 4, g = null, corte = null;
      var b = h('button.btn.chico', { type: 'button', onclick: function () {
        if (g) { listo(); return; }
        g = App.Grabadora.crear({ alTope: listo });
        g.empezar().then(function () {
          b.textContent = 'Listo';
          resultado.mostrar('info', 'Decí algo… (' + SEG + ' s)', { giro: true });
          corte = setTimeout(listo, SEG * 1000);
        }).catch(function (e) { g = null; resultado.mostrar('error', e.message); });
      } }, 'Probá cómo te entiende');
      function listo() {
        clearTimeout(corte);
        var grab = g; g = null; b.textContent = 'Probá cómo te entiende';
        var wav = grab && grab.terminar();
        if (!wav) { resultado.mostrar('aviso', 'No se grabó nada.'); return; }
        b.disabled = true; resultado.mostrar('info', 'Pasándolo a texto…', { giro: true });
        App.Grabadora.transcribir(wav).then(function (t) { resultado.mostrar('info', 'Entendí: «' + t + '»', { icono: 'ok' }); })
          .catch(function (e) { resultado.mostrar(e.status === 422 ? 'aviso' : 'error', e.status === 422 ? 'No se escuchó nada. Probá de nuevo, más cerca del micrófono.' : e.message); })
          .then(function () { b.disabled = false; });
      }
      return b;
    }

    function dibujarTranscripcion(elegido) {
      var t = estado.transcripcion, motor = elegido || t.motor;
      var nota = h('span', 'Tus audios a texto: el micrófono de la charla y las notas de voz de WhatsApp. ' + TRANSCRIPCION.nota[motor]);
      var seg = App.elegir({ forma: 'segmento', ancho: true, valor: motor, opciones: TRANSCRIPCION.opciones, alCambiar: function (v) {
        // la compu y OpenAI (con la clave de arriba) no piden nada más: se guardan ya; el servidor espera a «Guardar»
        if (v === 'local') guardar({ transcripcion: { motor: 'local' } }, 'Transcripción en esta compu.').catch(function (e) { App.aviso(e.message, true); });
        else if (v === 'openai' && hayClave()) guardar({ transcripcion: { motor: 'openai', secreto: NOMBRE } }, 'Transcripción con OpenAI.').catch(function (e) { App.aviso(e.message, true); });
        else dibujarTranscripcion(v);
      } });
      var filas = [['Transcripción', seg, { ancho: true, ayuda: nota }]];
      var guardadaAca = motor === t.motor;
      if (motor === 'openai' && !hayClave()) filas.push(['', h('div.voz-clave-estado', 'Para usar OpenAI, primero pegá la clave arriba, en «Clave de OpenAI».'), { ancho: true }]);
      else if (guardadaAca && App.Grabadora.puede()) {
        var res = cajaResultado();
        filas.push(['', acciones(res, botonEscuchar(res)), { ancho: true }]);
      }
      var hijos = [App.grupoForm(filas)];
      if (motor === 'local' && t.efectiva && t.efectiva.origen === 'entorno') hijos.push(App.avisoCaja('info', 'Esta instalación usa un servidor de voz compartido (' + t.efectiva.url + ').'));
      var falta = guardadaAca && t.efectiva && t.efectiva.falta;
      if (falta) hijos.push(App.avisoCaja('aviso', falta));
      if (motor === 'servidor') hijos.push.apply(hijos, formServidor('transcripcion', t, false, function (c) { return { transcripcion: c }; }, 'Transcripción con tu servidor activada.'));
      App.add(App.vaciar(cajas.transcripcion), hijos);
    }

    /* un servidor local: la dirección, el modelo y (para hablar) la voz. Sin clave: la mayoría no pide una */
    function formServidor(cual, t, conVoz, armar, texto) {
      var resultado = cajaResultado();
      var url = h('input.campo', { value: t.motor === 'servidor' ? t.url : '', placeholder: conVoz ? 'http://localhost:8880/v1' : 'http://localhost:8080/v1', spellcheck: 'false', autocomplete: 'off', maxlength: 300 });
      var modelo = h('input.campo', { value: t.motor === 'servidor' ? t.modelo : '', placeholder: conVoz ? 'kokoro' : 'el que pida el servidor (podés dejarlo vacío)', spellcheck: 'false', autocomplete: 'off', maxlength: 120 });
      var voz = conVoz ? selectorVoz(t.motor === 'servidor' ? t.voz : '', '') : null;
      var notaVoces = h('div.ayuda.antes.voz-nota');
      /* las voces las dice el servidor (Kokoro-FastAPI publica /v1/audio/voices); si no, se escribe el nombre */
      function cargarVoces() {
        if (!voz) return;
        var u = url.value.trim();
        if (!/^https?:\/\/\S+$/.test(u)) { voz.poner([]); notaVoces.textContent = ''; return; }
        notaVoces.textContent = 'Buscando las voces del servidor…';
        api().get('/api/voz/voces', { url: u }).then(function (r) {
          voz.poner(r.voces);
          notaVoces.textContent = r.voces.length ? '' : 'El servidor no dice qué voces tiene: escribí el nombre (por ejemplo ef_dora).';
        }).catch(function () { voz.poner([]); notaVoces.textContent = ''; });
      }
      if (voz) { url.addEventListener('change', cargarVoces); cargarVoces(); }
      function sobre() { return { motor: 'servidor', url: url.value.trim(), modelo: modelo.value.trim(), voz_nombre: voz ? voz.valor() : undefined }; }
      var guardarB = botonGuardar(t.motor === 'servidor' ? 'Guardar' : 'Guardar y activar', resultado, false, function () {
        if (!url.value.trim()) { resultado.mostrar('aviso', 'Poné la dirección del servidor.'); return Promise.resolve(); }
        var c = { motor: 'servidor', url: url.value.trim(), modelo: modelo.value.trim(), secreto: '' };
        if (voz) c.voz = voz.valor();
        return guardar(armar(c), texto);
      });
      var filas = [['Dirección', url, { ancho: true }], ['Modelo', modelo, { ancho: true, opcional: true }]];
      if (voz) filas.push(['Voz', [notaVoces, voz], { ancho: true, opcional: true }]);
      filas[filas.length - 1][1] = [filas[filas.length - 1][1], acciones(resultado, botonProbar(cual, resultado, sobre), guardarB)];
      var falta = t.motor === 'servidor' && t.efectiva && t.efectiva.falta;
      var pie = 'Tiene que hablar la API de OpenAI. Si corre en tu compu, lo que decís no sale de ella.' +
        (conVoz ? ' Las voces en español de Kokoro suenan españolas; para acento argentino, Piper tiene una voz rioplatense (es_AR-daniela-high).' : '');
      return [App.grupoForm(filas, pie), falta ? App.avisoCaja('aviso', falta) : null];
    }

    /* ---- conversar con la secretaría: una sola forma ---- */
    function formaGuardada() {
      if (estado.vivo && estado.vivo.motor === 'live') return 'live';
      if (estado.vivo && estado.vivo.motor === 'openai') return 'vivo';
      return estado.habla.motor !== 'apagada' ? 'ida' : 'apagado';
    }
    var FORMAS = [
      { valor: 'live', titulo: 'Llamada en vivo con GPT-Live', bajada: 'El modelo nuevo de OpenAI: te escucha mientras habla, acompaña con un «ajá» y la interrumpís sin cortes. Todo lo de la oficina lo sigue haciendo ella.',
        etiquetas: ['Recomendada', 'Solo OpenAI', 'Unos US$0,07 por minuto'] },
      { valor: 'vivo', titulo: 'Llamada en vivo por turnos (Realtime)', bajada: 'La alternativa a GPT-Live: contesta al toque y la podés interrumpir, pero habla por turnos. Todo lo de la oficina lo sigue haciendo ella.',
        etiquetas: ['Alternativa', 'Solo OpenAI', 'Más cara en llamadas largas'] },
      { valor: 'ida', titulo: 'Ida y vuelta', bajada: 'Hablás, se pasa a texto (con la transcripción de arriba), te contesta y te lo lee en voz alta.',
        etiquetas: ['Más barato', 'OpenAI o en tu compu', 'Unos segundos de espera'] },
      { valor: 'apagado', titulo: 'Apagado', bajada: 'Sin «Conversar» en la charla. El micrófono para dictar sigue andando.', etiquetas: [] }
    ];

    function dibujarConversar() {
      var guardada = formaGuardada(), elegida = forma || guardada;
      var lista = h('div.voz-opciones', { role: 'radiogroup', 'aria-label': 'Cómo conversar' });
      FORMAS.forEach(function (f) {
        var si = f.valor === elegida;
        var cab = h('button.voz-opcion-cab', { type: 'button', role: 'radio', 'aria-checked': si ? 'true' : 'false', onclick: function () {
          if (f.valor === elegida) return;
          // apagar no pide nada más: se guarda ya; las otras se abren y esperan a «Guardar»
          if (f.valor === 'apagado') { guardar({ vivo: { motor: 'apagada' }, habla: { motor: 'apagada' } }, 'Conversar apagado.').catch(function (e) { App.aviso(e.message, true); }); return; }
          forma = f.valor; dibujarConversar();
        } }, h('span.voz-radio'), h('span.voz-opcion-txt', h('b', f.titulo, f.valor === guardada && f.valor !== 'apagado' ? h('span.voz-chip', 'activa') : null),
          h('small', f.bajada),
          f.etiquetas.length ? h('span.voz-etiquetas', f.etiquetas.map(function (e) { return h('span.voz-etq', e); })) : null));
        var cuerpo = si && f.valor === 'vivo' ? formVivo() : si && f.valor === 'live' ? formLive() : si && f.valor === 'ida' ? formIda() : null;
        lista.appendChild(h('div.voz-opcion' + (si ? '.si' : ''), cab, cuerpo ? h('div.voz-opcion-cuerpo', cuerpo) : null));
      });
      App.add(App.vaciar(cajas.conversar), App.grupoForm([['Conversar con ' + nombreSec(), lista,
        { ancho: true, ayuda: 'Cómo te contesta cuando tocás «Conversar» en la charla.' }]]));
    }

    /* la llamada en vivo: voz y modelo de OpenAI Realtime */
    function formVivo() {
      var t = estado.vivo, res = cajaResultado(), activa = t.motor === 'openai';
      var voz = selectorVoz(activa ? t.voz : '', t.openai.voz);
      voz.poner(t.openai.voces);
      var modelo = h('select.campo', t.openai.modelos.map(function (m) { return h('option', { value: m }, MODELOS_VIVO[m] || m); }));
      modelo.value = (activa && t.modelo) || t.openai.modelo;
      // cómo habla (acento, tono): va en las instrucciones de la llamada; lo que es igual al de la app se guarda vacío
      var como = campoComo(t.instrucciones, t.openai.instrucciones);
      var instrucciones = function () { return como.value.trim(); };
      var probar = botonProbarLlamada('openai', res, function () { return { modelo: modelo.value, voz: voz.valor(), instrucciones: instrucciones() }; });
      var guardarB = botonGuardar(activa ? 'Guardar' : 'Guardar y activar', res, true, function () {
        return guardar({ vivo: { motor: 'openai', secreto: NOMBRE, voz: voz.valor(), instrucciones: instrucciones(), modelo: modelo.value === t.openai.modelo ? '' : modelo.value } }, 'Llamada en vivo activada.');
      });
      var falta = activa && t.efectiva && t.efectiva.falta;
      return [
        h('div.voz-campo', h('label', 'Voz'), h('div.ayuda.antes', 'Marin y Cedar son las más naturales.'), voz),
        h('div.voz-campo', h('label', 'Cómo habla'), h('div.ayuda.antes', AYUDA_COMO), como),
        h('div.voz-campo', h('label', 'Modelo'), modelo),
        acciones(res, probar, guardarB), falta ? App.avisoCaja('aviso', falta) : null];
    }

    /* la llamada con GPT-Live: voz (las primeras son de habla hispana), cómo habla y modelo */
    function formLive() {
      var t = estado.vivo, L = t.live || { modelos: [], voces: [], modelo: '', voz: '' }, res = cajaResultado(), activa = t.motor === 'live';
      var voz = selectorVoz(activa ? t.voz : '', L.voz);
      voz.poner(L.voces);
      var modelo = h('select.campo', L.modelos.map(function (m) { return h('option', { value: m }, MODELOS_LIVE[m] || m); }));
      modelo.value = (activa && t.modelo) || L.modelo;
      if (!modelo.value) modelo.value = L.modelo; // lo guardado ya no está (gpt-live-1, obsoleto): el de por defecto
      var como = campoComo(t.instrucciones, t.openai.instrucciones);
      var instrucciones = function () { return como.value.trim(); };
      var probar = botonProbarLlamada('live', res, function () { return { modelo: modelo.value, voz: voz.valor(), instrucciones: instrucciones() }; });
      var guardarB = botonGuardar(activa ? 'Guardar' : 'Guardar y activar', res, true, function () {
        return guardar({ vivo: { motor: 'live', secreto: NOMBRE, voz: voz.valor(), instrucciones: instrucciones(), modelo: modelo.value === L.modelo ? '' : modelo.value } }, 'Llamada con GPT-Live activada.');
      });
      var falta = activa && t.efectiva && t.efectiva.falta;
      return [
        h('div.voz-campo', h('label', 'Voz'), h('div.ayuda.antes', 'Calandria, Hornero y Compás son argentinas; Luciérnaga y Destello, mexicanas.'), voz),
        h('div.voz-campo', h('label', 'Cómo habla'), h('div.ayuda.antes', AYUDA_COMO), como),
        L.modelos.length > 1 ? h('div.voz-campo', h('label', 'Modelo'), modelo) : null, // con uno solo no hay nada que elegir
        acciones(res, probar, guardarB), falta ? App.avisoCaja('aviso', falta) : null];
    }

    /* el ida y vuelta: con qué voz se leen las respuestas (OpenAI o un servidor local) */
    function formIda() {
      var t = estado.habla;
      var motor = motorIda || (t.motor === 'servidor' ? 'servidor' : 'openai');
      var caja = h('div');
      var seg = App.elegir({ forma: 'segmento', ancho: true, valor: motor, opciones: [{ valor: 'openai', titulo: 'OpenAI' }, { valor: 'servidor', titulo: 'Servidor local' }],
        alCambiar: function (v) { motorIda = v; dibujarConversar(); } });
      if (motor === 'openai') {
        var res = cajaResultado(), activa = t.motor === 'openai' && formaGuardada() === 'ida';
        var voz = selectorVoz(t.motor === 'openai' ? t.voz : '', t.openai.voz);
        voz.poner(t.openai.voces);
        // cómo habla (acento, tono): OpenAI lo sigue con gpt-4o-mini-tts; vacío = el de la app (español de Argentina)
        var como = campoComo(t.motor === 'openai' ? t.instrucciones : '', t.openai.instrucciones);
        var instrucciones = function () { return como.value.trim(); };
        var probar = botonProbar('habla', res, function () { return { motor: 'openai', voz_nombre: voz.valor(), instrucciones: instrucciones() || t.openai.instrucciones }; });
        var guardarB = botonGuardar(activa ? 'Guardar' : 'Guardar y activar', res, true, function () {
          return guardar({ vivo: { motor: 'apagada' }, habla: { motor: 'openai', secreto: NOMBRE, voz: voz.valor(), instrucciones: instrucciones() } }, 'Ida y vuelta con OpenAI activado.');
        });
        var falta = activa && t.efectiva && t.efectiva.falta;
        App.add(caja, [
          h('div.voz-campo', h('label', 'Voz'), voz),
          h('div.voz-campo', h('label', 'Cómo habla'), h('div.ayuda.antes', AYUDA_COMO), como),
          acciones(res, probar, guardarB), falta ? App.avisoCaja('aviso', falta) : null]);
      } else {
        App.add(caja, formServidor('habla', t, true, function (c) { return { vivo: { motor: 'apagada' }, habla: c }; }, 'Ida y vuelta con tu servidor activado.'));
      }
      return [h('div.voz-campo', h('label', 'Con qué voz te contesta'), seg), caja];
    }

    App.add(hj.cuerpo, [cajas.clave, cajas.transcripcion, cajas.conversar]);
    refrescar();
    return hj;
  }
  return { pintar: pintar };
})();
