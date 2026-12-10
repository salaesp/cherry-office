/* Gemini Live en el navegador (la llamada en vivo con Gemini, y su «Probar» en Ajustes › Voz). A diferencia de OpenAI no hay
   WebRTC: es un WebSocket directo a Google con un token efímero que da la oficina (POST /api/voz/gemini; la clave nunca llega acá),
   y el audio va a mano:
   - Micrófono: getUserMedia (con cancelación de eco) → un AudioWorklet que lo baja a PCM de 16 bits a 16 kHz, de a 40 ms.
   - Parlante: el PCM de 24 kHz que manda Gemini se encola en un AudioContext; al interrumpirla (`interrupted`) se vacía la cola.
   App.GeminiVivo.conectar(datos, alMensaje, alCerrar) → promesa de {enviar(obj), cerrar()} cuando Gemini confirmó la sesión.
   App.GeminiVivo.microfono(alAudio(base64), alNivel(0..1)) → promesa de {cerrar()}.
   App.GeminiVivo.parlante(alCambiar(hablando)) → {tocar(base64), vaciar(), hablando(), cerrar()}. */
window.App = window.App || {};
App.GeminiVivo = (function () {
  'use strict';

  function aBase64(bytes) {
    var s = '', T = 0x8000;
    for (var i = 0; i < bytes.length; i += T) s += String.fromCharCode.apply(null, bytes.subarray(i, i + T));
    return btoa(s);
  }
  function deBase64(b64) {
    var s = atob(b64), b = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }

  /* Abre el WebSocket con el token y manda la sesión; resuelve con `setupComplete`. Los mensajes de Gemini pueden llegar como
     texto o como binario (JSON igual): se aceptan los dos. */
  function conectar(datos, alMensaje, alCerrar) {
    return new Promise(function (ok, mal) {
      var listo = false, cerrado = false;
      var ws;
      try { ws = new WebSocket(datos.url + '?access_token=' + encodeURIComponent(datos.token)); } catch (e) { mal(e); return; }
      ws.binaryType = 'arraybuffer';
      var t = setTimeout(function () { if (!listo) { cerrar(); mal(new Error('Gemini no contestó.')); } }, 15000);
      function enviar(o) { if (ws.readyState === 1) ws.send(JSON.stringify(o)); }
      function cerrar() { if (cerrado) return; cerrado = true; try { ws.close(1000); } catch (e) {} }
      ws.onopen = function () { enviar({ setup: datos.setup }); };
      ws.onmessage = function (e) {
        var m;
        try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)); } catch (x) { return; }
        if (!listo && m.setupComplete) { listo = true; clearTimeout(t); ok({ enviar: enviar, cerrar: cerrar }); return; }
        if (listo) alMensaje(m);
      };
      ws.onclose = function (e) {
        clearTimeout(t);
        var motivo = (e && e.reason) || '';
        if (!listo) { mal(new Error('Gemini cortó la conexión' + (motivo ? ': ' + motivo : '') + '.')); return; }
        if (!cerrado && alCerrar) alCerrar(motivo, e && e.code);
        cerrado = true;
      };
    });
  }

  /* El procesador del micrófono: baja lo que llega (a la frecuencia de la placa de sonido) a 16 kHz y manda bloques de 40 ms. */
  var WORKLET = [
    'class Mic16k extends AudioWorkletProcessor {',
    '  constructor() { super(); this.paso = sampleRate / 16000; this.pos = 0; this.ant = 0; this.buf = new Int16Array(640); this.n = 0; }',
    '  process(entradas) {',
    '    var e = entradas[0] && entradas[0][0]; if (!e) return true;',
    '    var suma = 0;',
    '    for (var i = 0; i < e.length; i++) suma += e[i] * e[i];',
    '    while (this.pos < e.length) {',
    '      var i0 = Math.floor(this.pos), f = this.pos - i0;',
    '      var a = i0 === 0 ? this.ant : e[i0 - 1], b = e[i0];',
    '      var x = a + (b - a) * f;',
    '      x = Math.max(-1, Math.min(1, x));',
    '      this.buf[this.n++] = x < 0 ? x * 0x8000 : x * 0x7fff;',
    '      if (this.n === this.buf.length) { this.port.postMessage({ pcm: this.buf.buffer, nivel: Math.sqrt(suma / e.length) }, [this.buf.buffer]); this.buf = new Int16Array(640); this.n = 0; }',
    '      this.pos += this.paso;',
    '    }',
    '    this.pos -= e.length; this.ant = e[e.length - 1];',
    '    return true;',
    '  }',
    '}',
    'registerProcessor("mic-16k", Mic16k);'
  ].join('\n');

  function microfono(alAudio, alNivel) {
    var ctx = null, st = null, nodo = null;
    function cerrar() {
      try { if (nodo) { nodo.port.onmessage = null; nodo.disconnect(); } } catch (e) {}
      if (st) st.getTracks().forEach(function (t) { t.stop(); });
      try { if (ctx) ctx.close(); } catch (e) {}
    }
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }).then(function (s) {
      st = s;
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      var url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      return ctx.audioWorklet.addModule(url).then(function () { URL.revokeObjectURL(url); });
    }).then(function () {
      nodo = new AudioWorkletNode(ctx, 'mic-16k');
      nodo.port.onmessage = function (e) {
        alAudio(aBase64(new Uint8Array(e.data.pcm)));
        if (alNivel) alNivel(Math.min(1, e.data.nivel * 2));
      };
      // el nodo tiene que llegar a la salida para que el navegador lo haga correr: pasa por una ganancia en cero
      var mudo = ctx.createGain(); mudo.gain.value = 0;
      ctx.createMediaStreamSource(st).connect(nodo);
      nodo.connect(mudo); mudo.connect(ctx.destination);
      if (ctx.state === 'suspended') ctx.resume();
      return { cerrar: cerrar };
    }).catch(function (e) { cerrar(); throw e; });
  }

  /* Encola el audio de Gemini (PCM de 16 bits, mono, 24 kHz) sin huecos entre pedazos. */
  function parlante(alCambiar) {
    var ctx = new (window.AudioContext || window.webkitAudioContext)();
    var siguiente = 0, fuentes = [], suena = false;
    function cambiar(v) { if (v !== suena) { suena = v; if (alCambiar) alCambiar(v); } }
    return {
      tocar: function (b64, frecuencia) {
        if (ctx.state === 'suspended') ctx.resume();
        var b = deBase64(b64);
        var n = b.length >> 1; if (!n) return;
        var dv = new DataView(b.buffer, b.byteOffset, n * 2);
        var buf = ctx.createBuffer(1, n, frecuencia || 24000), c = buf.getChannelData(0);
        for (var i = 0; i < n; i++) c[i] = dv.getInt16(i * 2, true) / 0x8000;
        var f = ctx.createBufferSource(); f.buffer = buf; f.connect(ctx.destination);
        var t = Math.max(ctx.currentTime + 0.03, siguiente);
        f.start(t); siguiente = t + buf.duration;
        fuentes.push(f);
        f.onended = function () { fuentes = fuentes.filter(function (x) { return x !== f; }); if (!fuentes.length) cambiar(false); };
        cambiar(true);
      },
      vaciar: function () {
        fuentes.forEach(function (f) { try { f.onended = null; f.stop(); } catch (e) {} });
        fuentes = []; siguiente = 0; cambiar(false);
      },
      hablando: function () { return suena; },
      cerrar: function () { this.vaciar(); try { ctx.close(); } catch (e) {} }
    };
  }

  /* La frecuencia de un mime de PCM («audio/pcm;rate=24000»); 24 kHz si no la dice. */
  function frecuencia(mime) { var m = /rate=(\d+)/.exec(mime || ''); return m ? Number(m[1]) : 24000; }

  return { conectar: conectar, microfono: microfono, parlante: parlante, frecuencia: frecuencia, disponible: function () { return !!(window.WebSocket && window.AudioWorkletNode && navigator.mediaDevices); } };
})();
