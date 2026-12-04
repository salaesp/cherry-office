/* Ajustes › Voz: «poné la clave acá y activala». Dos voces, cada una por separado:
   - Transcripción (tus audios → texto): en esta compu (Whisper), OpenAI o un servidor local (whisper.cpp, LM Studio…).
   - Voz hablada (las respuestas → voz, para el modo conversación con la secretaría): apagada, OpenAI o un servidor local
     (Kokoro-FastAPI, LocalAI…).
   La clave de OpenAI se pega en la misma pantalla, una sola para las dos, y se guarda como el secreto «openai» (Ajustes ›
   Secretos); no se vuelve a mostrar. A un servidor local no se le manda esa clave. «Probar» prueba lo que está en pantalla, sin
   guardar. API: GET /api/voz, POST /api/voz/probar y PUT /api/preferencias {voz: {transcripcion?, habla?, vivo?}}.
   - Conversación en vivo (OpenAI Realtime): si está prendida, «Conversar» la usa en vez del ida y vuelta (conversacion.js). */
window.App = window.App || {};
App.Voz = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var NOMBRE = 'openai';

  /* las dos voces: qué se puede elegir y qué se pide en cada caso */
  var VOCES = {
    transcripcion: {
      titulo: 'Transcripción', ayuda: 'Pasar tus audios a texto (el micrófono y las notas de voz de WhatsApp).',
      opciones: [{ valor: 'local', titulo: 'En esta compu' }, { valor: 'openai', titulo: 'OpenAI' }, { valor: 'servidor', titulo: 'Servidor local' }],
      nota: { local: 'Gratis y privado: el audio no sale de la compu.', openai: 'Más rápido; los audios se mandan a OpenAI y se paga por uso.',
        servidor: 'Un programa tuyo con la API de OpenAI (whisper.cpp, LM Studio, faster-whisper-server…).' },
      ejemploUrl: 'http://localhost:8080/v1', ejemploModelo: 'el que pida el servidor (podés dejarlo vacío)'
    },
    habla: {
      titulo: 'Voz hablada', ayuda: 'Que la secretaría te conteste en voz alta, en el modo conversación.',
      opciones: [{ valor: 'apagada', titulo: 'Apagada' }, { valor: 'openai', titulo: 'OpenAI' }, { valor: 'servidor', titulo: 'Servidor local' }],
      nota: { apagada: 'Sin voz: la conversación no está disponible.', openai: 'Las respuestas se mandan a OpenAI para pasarlas a voz; se paga por uso.',
        servidor: 'Un programa tuyo con la API de OpenAI (Kokoro-FastAPI, LocalAI…).' },
      ejemploUrl: 'http://localhost:8880/v1', ejemploModelo: 'kokoro', voz: true, ejemploVoz: 'ef_dora'
    },
    vivo: {
      titulo: 'Conversación en vivo', ayuda: 'Charlar con la secretaría como en una llamada: contesta al toque y la podés interrumpir.',
      opciones: [{ valor: 'apagada', titulo: 'Apagada' }, { valor: 'openai', titulo: 'OpenAI' }],
      nota: { apagada: '«Conversar» usa el ida y vuelta: tu voz pasa a texto y la respuesta se lee con la voz hablada.',
        openai: 'Con OpenAI Realtime: la voz solo escucha y habla, todo lo de la oficina lo sigue haciendo la secretaría. Se paga por minuto de charla (más caro que el ida y vuelta).' }
    }
  };
  var MODELOS_VIVO = { 'gpt-realtime-2.1': 'La mejor (gpt-realtime-2.1)', 'gpt-realtime-2.1-mini': 'Más barata (gpt-realtime-2.1-mini)' };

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

  function pintar(crear) {
    var hj = crear({ titulo: 'Voz' });
    var estado = null;
    var cajas = { transcripcion: h('div.aj-bloques'), habla: h('div.aj-bloques'), vivo: h('div.aj-bloques') };
    var selectores = {};

    function refrescar() {
      return api().get('/api/voz').then(function (r) { estado = r; dibujar('transcripcion'); dibujar('habla'); if (r.vivo) dibujar('vivo'); })
        .catch(function (e) { App.add(App.vaciar(cajas.transcripcion), App.avisoCaja('error', e.message)); });
    }
    function guardar(cual, cambios, texto) {
      var c = {}; c[cual] = cambios;
      return api().put('/api/preferencias', { voz: c }).then(function (r) {
        // que el resto de la app (p. ej. «Conversar») vea el cambio sin recargar
        if (r && r.voz && App.E && App.E.estado) App.E.estado.voz = r.voz;
        if (texto) App.guardado(texto); return refrescar(); });
    }

    /* el detalle de una voz según lo elegido en el selector (que puede no estar guardado todavía) */
    function dibujar(cual, elegido) {
      var cfg = VOCES[cual], t = estado[cual];
      var motor = elegido || t.motor;
      if (selectores[cual] && !elegido) selectores[cual].poner(motor);
      var hijos = [];
      if (cual === 'transcripcion' && motor === 'local' && t.efectiva && t.efectiva.origen === 'entorno') {
        hijos.push(App.avisoCaja('info', 'Esta instalación usa un servidor de voz compartido (' + t.efectiva.url + ').'));
      }
      if (motor === 'openai') hijos.push.apply(hijos, formOpenAI(cual, t));
      if (motor === 'servidor') hijos.push.apply(hijos, formServidor(cual, t, cfg));
      App.add(App.vaciar(cajas[cual]), hijos);
    }

    /* el resultado de «Probar» o de guardar, en una caja de color debajo del formulario */
    function cajaResultado() {
      var el = h('div');
      el.mostrar = function (tono, texto, op) { App.add(App.vaciar(el), App.avisoCaja(tono, texto, op)); };
      el.limpiar = function () { App.vaciar(el); };
      return el;
    }
    function botonProbar(cual, resultado, sobre) {
      var b = h('button.btn.chico', { type: 'button', onclick: function () {
        b.disabled = true; resultado.mostrar('info', 'Probando…', { giro: true });
        api().post('/api/voz/probar', Object.assign({ voz: cual }, sobre())).then(function (r) {
          resultado.mostrar(r.ok ? 'info' : 'error', r.mensaje, r.ok ? { icono: 'ok' } : null);
          // la voz hablada devuelve un saludo: que se escuche
          if (r.ok && r.audio) { try { new Audio('data:' + (r.mime || 'audio/mpeg') + ';base64,' + r.audio).play(); } catch (e) {} }
        }).catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { b.disabled = false; });
      } }, 'Probar');
      return b;
    }

    /* OpenAI: la clave (una sola para las dos voces) y, para la voz hablada, qué voz */
    function formOpenAI(cual, t) {
      var hay = t.clave && t.clave.hay && t.clave.nombre === NOMBRE;
      var resultado = cajaResultado();
      var clave = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false',
        placeholder: hay ? 'Ya está guardada (pegá otra para cambiarla)' : 'Pegá tu clave de OpenAI (sk-…)' });
      var voz = null, como = null, modelo = null;
      if (cual === 'vivo') {
        voz = selectorVoz(t.motor === 'openai' ? t.voz : '', t.openai.voz);
        voz.poner(t.openai.voces);
        modelo = h('select.campo', t.openai.modelos.map(function (m) { return h('option', { value: m }, MODELOS_VIVO[m] || m); }));
        modelo.value = (t.motor === 'openai' && t.modelo) || t.openai.modelo;
      } else if (VOCES[cual].voz) {
        voz = selectorVoz(t.motor === 'openai' ? t.voz : '', t.openai.voz);
        voz.poner(t.openai.voces);
        // cómo habla (acento, tono): OpenAI lo sigue con gpt-4o-mini-tts; vacío = el de la app (español de Argentina)
        como = h('textarea.campo', { rows: 2, maxlength: 500, placeholder: t.openai.instrucciones }, t.motor === 'openai' && t.instrucciones ? t.instrucciones : t.openai.instrucciones);
      }
      function instrucciones() { if (!como) return undefined; var v = como.value.trim(); return v === t.openai.instrucciones ? '' : v; }
      var guardarB = h('button.btn.primario.chico', { type: 'button', onclick: function () {
        var v = clave.value.trim();
        if (!v && !hay) { resultado.mostrar('aviso', 'Pegá la clave primero.'); return; }
        resultado.limpiar(); guardarB.disabled = true;
        var pedido = !v ? Promise.resolve()
          : (estadoSecreto() ? api().put('/api/secretos/' + NOMBRE, { campos: { token: v } })
            : api().post('/api/secretos', { nombre: NOMBRE, servicio: 'openai', campos: { token: v } }));
        var cambios = { motor: 'openai', secreto: NOMBRE };
        if (voz) cambios.voz = voz.valor();
        if (como) cambios.instrucciones = instrucciones();
        if (modelo) cambios.modelo = modelo.value === t.openai.modelo ? '' : modelo.value;
        pedido.then(function () { return guardar(cual, cambios, VOCES[cual].titulo + ' con OpenAI activada.'); })
          .catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { guardarB.disabled = false; });
      } }, hay ? 'Guardar' : 'Guardar y activar');
      var probar = botonProbar(cual, resultado, function () { return { motor: 'openai', clave: clave.value.trim(), voz_nombre: voz ? voz.valor() : undefined, instrucciones: como ? (instrucciones() || t.openai.instrucciones) : undefined, modelo: modelo ? modelo.value : undefined }; });
      var filas = [['Clave de OpenAI', clave, { ancho: true }]];
      if (modelo) {
        filas.push(['Voz', voz, { ancho: true, ayuda: 'Marin y Cedar son las más naturales. Con cualquiera, se le pide que hable en rioplatense.' }]);
        filas.push(['Modelo', modelo, { ancho: true }]);
      } else if (voz) {
        filas.push(['Voz', voz, { ancho: true }]);
        filas.push(['Cómo habla', como, { ancho: true, ayuda: 'El acento y el tono. Por ejemplo: español de Argentina, rioplatense, con voseo.' }]);
      }
      filas[filas.length - 1][1] = [filas[filas.length - 1][1], h('div.acciones.voz-acciones', probar, guardarB)];
      var falta = t.motor === 'openai' && t.efectiva && t.efectiva.falta;
      return [App.grupoForm(filas, 'La clave se guarda cifrada en Ajustes › Secretos (como «' + NOMBRE + '»), sirve para todas las voces y no se vuelve a mostrar.'),
        falta ? App.avisoCaja('aviso', falta) : null, resultado];
    }

    /* un servidor local: la dirección, el modelo y (para hablar) la voz. Sin clave: la mayoría no pide una */
    function formServidor(cual, t, cfg) {
      var resultado = cajaResultado();
      var url = h('input.campo', { value: t.motor === 'servidor' ? t.url : '', placeholder: cfg.ejemploUrl, spellcheck: 'false', autocomplete: 'off', maxlength: 300 });
      var modelo = h('input.campo', { value: t.motor === 'servidor' ? t.modelo : '', placeholder: cfg.ejemploModelo, spellcheck: 'false', autocomplete: 'off', maxlength: 120 });
      var voz = cfg.voz ? selectorVoz(t.motor === 'servidor' ? t.voz : '', '') : null;
      var notaVoces = h('div.ayuda.antes.voz-nota');
      /* las voces las dice el servidor (Kokoro-FastAPI publica /v1/audio/voices); si no, se escribe el nombre */
      function cargarVoces() {
        if (!voz) return;
        var u = url.value.trim();
        if (!/^https?:\/\/\S+$/.test(u)) { voz.poner([]); notaVoces.textContent = ''; return; }
        notaVoces.textContent = 'Buscando las voces del servidor…';
        api().get('/api/voz/voces', { url: u }).then(function (r) {
          voz.poner(r.voces);
          notaVoces.textContent = r.voces.length ? '' : 'El servidor no dice qué voces tiene: escribí el nombre (por ejemplo ' + cfg.ejemploVoz + ').';
        }).catch(function () { voz.poner([]); notaVoces.textContent = ''; });
      }
      if (voz) { url.addEventListener('change', cargarVoces); cargarVoces(); }
      function sobre() { return { motor: 'servidor', url: url.value.trim(), modelo: modelo.value.trim(), voz_nombre: voz ? voz.valor() : undefined }; }
      var guardarB = h('button.btn.primario.chico', { type: 'button', onclick: function () {
        if (!url.value.trim()) { resultado.mostrar('aviso', 'Poné la dirección del servidor.'); return; }
        resultado.limpiar(); guardarB.disabled = true;
        var cambios = { motor: 'servidor', url: url.value.trim(), modelo: modelo.value.trim(), secreto: '' };
        if (voz) cambios.voz = voz.valor();
        guardar(cual, cambios, VOCES[cual].titulo + ' con tu servidor activada.')
          .catch(function (e) { resultado.mostrar('error', e.message); }).then(function () { guardarB.disabled = false; });
      } }, t.motor === 'servidor' ? 'Guardar' : 'Guardar y activar');
      var filas = [['Dirección', url, { ancho: true }], ['Modelo', modelo, { ancho: true, opcional: true }]];
      if (voz) filas.push(['Voz', [notaVoces, voz], { ancho: true, opcional: true }]);
      filas[filas.length - 1][1] = [filas[filas.length - 1][1], h('div.acciones.voz-acciones', botonProbar(cual, resultado, sobre), guardarB)];
      var falta = t.motor === 'servidor' && t.efectiva && t.efectiva.falta;
      var pie = 'Tiene que hablar la API de OpenAI. Si corre en tu compu, lo que decís no sale de ella.' +
        (cfg.voz ? ' Las voces en español de Kokoro suenan españolas; para acento argentino, Piper tiene una voz rioplatense (es_AR-daniela-high).' : '');
      return [App.grupoForm(filas, pie),
        falta ? App.avisoCaja('aviso', falta) : null, resultado];
    }

    /* ¿ya hay un secreto «openai»? (para crearlo o cambiarle el valor) */
    function estadoSecreto() {
      return ['transcripcion', 'habla', 'vivo'].some(function (k) { var c = estado[k] && estado[k].clave; return c && c.nombre === NOMBRE && c.hay; });
    }

    function bloque(cual) {
      var cfg = VOCES[cual];
      var nota = h('span');
      function ponerNota(v) { nota.textContent = cfg.ayuda + ' ' + cfg.nota[v]; }
      selectores[cual] = App.elegir({ forma: 'segmento', ancho: true, etiqueta: cfg.titulo, valor: cfg.opciones[0].valor, opciones: cfg.opciones, alCambiar: function (v) {
        ponerNota(v);
        // apagar o volver a la compu no pide nada más: se guarda ya; lo demás espera a «Guardar»
        if (v === 'local' || v === 'apagada') guardar(cual, { motor: v }, cfg.titulo + (v === 'local' ? ' en esta compu.' : ' apagada.')).catch(function (e) { App.aviso(e.message, true); });
        else dibujar(cual, v);
      } });
      var poner = selectores[cual].poner;
      selectores[cual].poner = function (v) { poner(v); ponerNota(v); };
      ponerNota(cfg.opciones[0].valor);
      // el título y lo que hace cada opción arriba; el selector a lo ancho, abajo (con tres opciones al costado quedaba apretado)
      return [App.grupoForm([[cfg.titulo, selectores[cual], { ancho: true, ayuda: nota }]]), cajas[cual]];
    }

    App.add(hj.cuerpo, [bloque('transcripcion'), bloque('habla'), bloque('vivo'),
      h('div.ayuda', 'Con la voz hablada o la conversación en vivo lista, en la charla con la secretaría aparece «Conversar»: hablás, te contesta en voz alta y vuelve a escucharte.')]);
    refrescar();
    return hj;
  }
  return { pintar: pintar };
})();
