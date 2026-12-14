/* Modo conversación con la secretaría (issue #69): un ida y vuelta por voz, manos libres, sin salir de la charla.
   Al tocar el botón de ondas, el campo de texto queda y ese botón se vuelve la pastilla «••• Detener» (como Claude); lo que decís
   y lo que contesta queda escrito en la charla de siempre (nada se repite aparte).
   - Escuchar: graba con App.Grabadora y mira el volumen cada 100 ms; corta tras ~0,8 s de silencio. El umbral se ajusta al
     ruido del lugar. Un tonito al empezar a escucharte y otro al recibir lo que dijiste.
   - Pensando: se pasa a texto (Ajustes › Voz › Transcripción) y le llega como nota de voz. Mientras trabaja, lee en voz alta lo que
     va escribiendo entre paso y paso (GET /api/chat/vivo, vía App.Agente.vivo); si no dice nada, suena «Dale, ya lo veo.» y,
     cada tanto, algo como «Sigo con esto».
   - Hablando: cada texto se parte en frases y se pide de a una (POST /api/voz/hablar), con la siguiente pedida mientras suena la
     anterior. Si hablás fuerte mientras habla (o tocás «Interrumpir»), se calla y te escucha.
   Se corta con «Detener» o yendo a otra charla.
   En vivo (Ajustes › Voz › Conversación en vivo = OpenAI): en vez de todo lo de arriba, una llamada por WebRTC con OpenAI Realtime
   (`iniciarVivo`). El backend da una clave efímera (POST /api/voz/vivo; la de OpenAI nunca llega acá). La voz en vivo solo escucha
   y habla, pero es la misma secretaría en primera persona: lo que pedís lo hace con la herramienta `trabajar_en_la_oficina` (va a la
   charla como nota de voz), va contando avances mientras trabaja y después la respuesta. Interrumpir es hablarle encima.
   Con GPT-Live (`iniciarLive`) lo que delega la llamada lo trabaja la oficina (backend/src/voz-llamada.ts: POST /api/voz/llamada/pedido
   y GET /api/voz/llamada/esperar), igual que en la app de Android; acá solo se pasa el pedido y se devuelve lo que manda.
   Con Gemini Live (`iniciarGemini`) igual, pero por WebSocket directo a Google en vez de WebRTC (App.GeminiVivo). */
window.App = window.App || {};
App.Conversacion = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var CHEQUEO = 100;        // ms entre mediciones de volumen
  var SILENCIO = 800;       // ms callado para dar por terminado lo que dijiste
  var PRIMER_RELLENO = 1500; // ms pensando, sin decir nada, antes de «Dale, ya lo veo.»
  var OTRO_RELLENO = 9000;   // ms sin decir nada antes de otro relleno
  var RELLENOS = ['Dale, ya lo veo.', 'Sigo con esto, un momento.', 'Ya casi lo tengo.'];
  var activa = null;        // la conversación en curso: {a, el, redactar, terminar}
  /* quien quiera saber cómo va la llamada (la isla de la app de escritorio, isla-puente.js): fn({estado, texto, nivel?, habla?}).
     estado: escuchando | pensando | hablando | pausa | fin */
  var oyente = null, ultimoNivel = 0;
  function contar(o) { if (oyente) { try { oyente(o); } catch (e) {} } }

  function icono() {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '16'); s.setAttribute('height', '16'); s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7'); s.setAttribute('stroke-linecap', 'round');
    s.innerHTML = '<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>';
    return s;
  }
  function vozDe() { return App.E && App.E.estado && App.E.estado.voz; }
  function motorVivo() { var v = vozDe(); return (v && v.vivo && v.vivo.motor) || 'apagada'; }
  function enVivo() { var m = motorVivo(); return m === 'openai' || m === 'live' || m === 'gemini'; }
  function vozLista() { var v = vozDe(); return enVivo() || !!(v && v.habla && v.habla.motor !== 'apagada'); }
  function arrancar(a, redactar) {
    var m = motorVivo();
    if (m === 'gemini' && App.GeminiVivo && App.GeminiVivo.disponible()) iniciarGemini(a, redactar);
    else if ((m === 'openai' || m === 'live') && window.RTCPeerConnection) (m === 'live' ? iniciarLive : iniciarVivo)(a, redactar);
    else iniciar(a, redactar);
  }
  function prevenir(e) { e.preventDefault(); }

  /* Lo que se ve mientras conversás (como Claude): el campo de texto queda y el botón de ondas se vuelve la pastilla «••• Detener».
     Los puntitos hacen de pelotita: escuchando, crecen con tu voz; hablando, saltan; pensando, respiran. `extra`: botones que
     van a su lado («Interrumpir» / «Seguir»). Devuelve {el, poner(estado, texto), nivel(0..1, hablás)}. */
  function vista(terminar, extra) {
    var pts = [h('i'), h('i'), h('i')];
    var lector = h('span.oculto-lector');
    var detener = h('button.btn.conv-detener', { type: 'button', onmousedown: prevenir, onclick: function () { terminar(); } },
      h('span.conv-puntos', { 'aria-hidden': 'true' }, pts), h('span', 'Detener'));
    var el = h('span.conv-controles', extra || null, detener, h('span', { role: 'status', 'aria-live': 'polite', style: 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)' }, lector));
    var ultimo = '';
    return {
      el: el,
      poner: function (e, texto) {
        el.dataset.estado = e;
        contar({ estado: e, texto: texto });
        detener.title = texto + ' · Tocá para terminar';
        lector.textContent = texto;
        if (e !== 'escuchando') pts.forEach(function (p) { p.style.height = ''; });
        detener.classList.remove('habla');
        // lo que falla se avisa una vez (en la pastilla no entra)
        if (e === 'pausa' && texto !== ultimo) App.aviso(texto, true);
        ultimo = e === 'pausa' ? texto : '';
      },
      nivel: function (v, habla) {
        var k = Math.min(1, Math.sqrt(Math.max(0, v)) * 1.6);
        var ahora = Date.now();
        if (oyente && ahora - ultimoNivel > 90) { ultimoNivel = ahora; contar({ nivel: k, habla: !!habla }); }
        [0.6, 1, 0.6].forEach(function (f, i) { pts[i].style.height = (5 + k * f * 11).toFixed(1) + 'px'; });
        detener.classList.toggle('habla', !!habla);
      }
    };
  }
  /* pone los controles en la barra de `redactar` en lugar del botón de ondas */
  function colocar(el, redactar) {
    redactar.classList.add('conversando');
    var conv = redactar.querySelector('.redactar-conversar');
    if (conv) { conv.classList.add('oculto'); conv.after(el); }
    else { var barra = redactar.querySelector('.redactar-barra'); if (barra) barra.appendChild(el); }
  }
  function sacar(el, redactar) {
    el.remove();
    contar({ estado: 'fin', texto: '' });
    if (!redactar) return;
    redactar.classList.remove('conversando');
    var conv = redactar.querySelector('.redactar-conversar');
    if (conv) conv.classList.remove('oculto');
  }

  /* El botón de la charla con la secretaría: cambia el campo de texto por la franja de la conversación. */
  function boton(a) {
    var b = h('button.btn.fantasma.icono.redactar-conversar', { type: 'button', title: 'Conversar con ' + a.nombre + ' por voz', onclick: function () {
      var redactar = b.closest('.redactar');
      if (!redactar) return;
      if (vozLista()) { arrancar(a, redactar); return; }
      // lo guardado puede ser más nuevo que lo que cargó la página: preguntar antes de mandar a Ajustes
      App.api.get('/api/preferencias').then(function (r) {
        if (r && r.voz && App.E && App.E.estado) App.E.estado.voz = r.voz;
      }).catch(function () {}).then(function () {
        if (vozLista()) { arrancar(a, redactar); return; }
        App.aviso('Para conversar, elegí con qué habla ' + a.nombre + ' en Ajustes › Voz (Voz hablada o Conversación en vivo).', true);
        App.Ajustes.abrir('voz');
      });
    }, 'aria-label': 'Conversar por voz' }, icono());
    return b;
  }

  /* Al repintar la charla (agente.js arma el pie de nuevo): si hay una conversación con `a`, sus controles pasan al campo nuevo. */
  function montar(a, redactar) {
    if (!activa || activa.a.id !== a.id) return;
    activa.redactar = redactar;
    colocar(activa.el, redactar);
  }

  /* El texto de una respuesta, para decirlo: sin markdown, sin código ni enlaces, partido en frases cortas. */
  function frases(t) {
    var s = String(t || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'un enlace')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/^\s*\|?[-:| ]+\|?\s*$/gm, ' ')
      .replace(/\|/g, ', ')
      .replace(/^\s{0,3}#{1,6}\s*/gm, '')
      .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, '')
      .replace(/[*_~>]+/g, '');
    var partes = s.split(/\n+|(?<=[.!?…])\s+/).map(function (x) { return x.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    // juntar las muy cortas (menos pedidos) y cortar las larguísimas en las comas
    var out = [];
    partes.forEach(function (p) {
      while (p.length > 600) { var i = p.lastIndexOf(', ', 600); if (i < 200) i = 600; out.push(p.slice(0, i + 1).trim()); p = p.slice(i + 1).trim(); }
      if (out.length && out[out.length - 1].length + p.length < 180) out[out.length - 1] += ' ' + p; else if (p) out.push(p);
    });
    return out;
  }

  /* Lo que falta decir de la respuesta final: le saca los textos que ya se leyeron mientras trabajaba. */
  function restante(respuesta, dichos) {
    var r = String(respuesta || '');
    dichos.forEach(function (d) {
      d = String(d || '').trim();
      if (!d) return;
      var i = r.indexOf(d);
      if (i >= 0) r = r.slice(0, i) + r.slice(i + d.length);
    });
    return r;
  }

  function hablar(texto) {
    return App.api.post('/api/voz/hablar', { texto: texto }).then(function (r) { return 'data:' + (r.mime || 'audio/mpeg') + ';base64,' + r.audio; });
  }

  /* Tonitos cortos (sin archivos): `escucho` sube, `recibido` baja. */
  var ctxAudio = null;
  function tono(notas) {
    try {
      ctxAudio = ctxAudio || new (window.AudioContext || window.webkitAudioContext)();
      if (ctxAudio.state === 'suspended') ctxAudio.resume();
      var t0 = ctxAudio.currentTime + 0.01, dur = 0.09;
      notas.forEach(function (f, i) {
        var o = ctxAudio.createOscillator(), g = ctxAudio.createGain(), s = t0 + i * dur;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.12, s + 0.015); g.gain.exponentialRampToValueAtTime(0.001, s + dur);
        o.connect(g); g.connect(ctxAudio.destination); o.start(s); o.stop(s + dur + 0.02);
      });
    } catch (e) {}
  }
  var ESCUCHO = [660, 880], RECIBIDO = [880, 660];

  function iniciar(a, redactar) {
    if (activa) activa.terminar();
    var estado = '', vivo = true, grab = null, timer = null, audio = null, sonando = false, turno = 0;
    var cola = [], dichos = [], visto = 0, esperando = false, ultimoSonido = 0, rellenos = [], nRelleno = 0, despegada = 0, sondeo = null;
    var seguir = h('button.btn.fantasma.chico.conv-seguir.oculto', { type: 'button', onmousedown: prevenir, onclick: function () { escuchar(); } }, 'Interrumpir');
    var v = vista(terminar, seguir), el = v.el;
    function pintarNivel(n, habla) { if (estado === 'escuchando') v.nivel(n, habla); }
    activa = { a: a, el: el, redactar: redactar, terminar: terminar };
    colocar(el, redactar);
    // los rellenos con la misma voz, pedidos una sola vez
    RELLENOS.forEach(function (t, i) { hablar(t).then(function (u) { rellenos[i] = u; }).catch(function () {}); });

    var vigia = setInterval(function () {
      if (!vivo) return;
      // fuiste a otra charla (la franja quedó afuera aunque se repinte): se corta
      if (el.isConnected) despegada = 0; else if (++despegada >= 3) { terminar(); return; }
      if (esperando && !sonando && estado === 'pensando') {
        var espera = nRelleno ? OTRO_RELLENO : PRIMER_RELLENO;
        var i = nRelleno ? 1 + ((nRelleno - 1) % (RELLENOS.length - 1)) : 0;
        if (Date.now() - ultimoSonido > espera && rellenos[i]) { nRelleno++; encolar([{ url: rellenos[i] }]); }
      }
    }, 300);

    function poner(e, texto) {
      estado = e;
      v.poner(e, texto);
      seguir.textContent = e === 'pausa' ? 'Seguir' : 'Interrumpir';
      seguir.classList.toggle('oculto', e !== 'hablando' && e !== 'pausa');
    }
    function pararAudio() { sonando = false; if (audio) { try { audio.pause(); } catch (e) {} audio = null; } }
    function soltarGrab() { clearInterval(timer); timer = null; if (grab) { try { grab.cancelar(); } catch (e) {} grab = null; } }
    function pararSondeo() { clearInterval(sondeo); sondeo = null; }

    /* Mide el volumen de `g` y llama a `alHablar()` cuando empezás a hablar y a `alCallar()` tras el silencio. `fuerte`: para
       interrumpir mientras suena su voz (umbral más alto y sostenido, por el eco de los parlantes). */
    function medir(g, op) {
      // `yaHablo`: venías hablando (interrumpiste): no se calibra con tu voz, se usa un piso fijo
      var inicio = op.yaHablo ? 0 : Date.now(), piso = op.yaHablo ? 0.04 : 0, n = 0, hablo = !!op.yaHablo, ultimaVoz = Date.now(), seguidas = 0, conVoz = 0;
      clearInterval(timer);
      timer = setInterval(function () {
        if (!vivo || grab !== g) return;
        var v = g.nivel(), ahora = Date.now();
        if (ahora - inicio < 500) { piso = (piso * n + v) / (++n); if (!op.fuerte) pintarNivel(v, false); return; }
        var umbral = op.fuerte ? Math.max(0.35, piso * 5) : Math.max(0.1, piso * 2.5);
        if (!op.fuerte) pintarNivel(v, v > umbral);
        if (v > umbral) {
          seguidas++; conVoz++;
          if (!hablo && seguidas >= (op.fuerte ? 3 : 2)) { hablo = true; if (op.alHablar) op.alHablar(); }
          ultimaVoz = ahora;
        } else seguidas = 0;
        if (hablo && op.alCallar && ahora - ultimaVoz > SILENCIO) {
          // un golpe o un ruido corto (menos de ~0,4 s con voz) no es que hablaste: se sigue escuchando. Si no, Whisper
          // «inventa» algo con el silencio (p. ej. «Subtítulos realizados por la comunidad de Amara.org»)
          if (!op.yaHablo && conVoz < 4) { hablo = false; conVoz = 0; return; }
          op.alCallar();
        }
      }, CHEQUEO);
    }

    /* Escuchar. `g` (opcional): una grabación ya andando (la que detectó que la interrumpiste). */
    function escuchar(g) {
      if (!vivo) return;
      pararAudio(); cola = []; esperando = false; pararSondeo();
      var mio = ++turno;
      poner('escuchando', 'Te escucho…');
      pintarNivel(0, false);
      if (g) { grab = g; medir(g, { yaHablo: true, alCallar: terminarTurno }); return; }
      soltarGrab();
      tono(ESCUCHO);
      // un instante, para que el tonito no entre en la medición del ruido
      setTimeout(function () {
        if (!vivo || mio !== turno) return;
        var nueva = App.Grabadora.crear({ alTope: function () { if (grab === nueva) terminarTurno(); } });
        grab = nueva;
        nueva.empezar().then(function () { if (grab === nueva) medir(nueva, { alCallar: terminarTurno }); })
          .catch(function (e) { if (grab === nueva) grab = null; poner('pausa', e.message); });
      }, 220);
    }

    function terminarTurno() {
      var g = grab;
      if (!g || !vivo) return;
      clearInterval(timer); timer = null; grab = null;
      var wav = g.terminar();
      if (!wav) { escuchar(); return; }
      var mio = ++turno;
      tono(RECIBIDO);
      poner('pensando', 'Te escuché. Pasándolo a texto…');
      App.Grabadora.transcribir(wav).then(function (texto) {
        if (!vivo || mio !== turno) return;
        texto = String(texto || '').trim();
        if (!texto) { escuchar(); return; }
        poner('pensando', a.nombre + ' lo está viendo…');
        dichos = []; visto = 0; esperando = true; nRelleno = 0; ultimoSonido = Date.now();
        App.Agente.conversar(a.id, App.Grabadora.MARCA + texto, function (respuesta) {
          if (!vivo || mio !== turno) return;
          leerVivo(mio);
          esperando = false; pararSondeo();
          var resto = frases(restante(respuesta, dichos));
          if (!resto.length && !dichos.length) { pararAudio(); cola = []; soltarGrab(); poner('pausa', 'No pude responder. Mirá la charla y tocá «Seguir» para volver a hablar.'); return; }
          if (resto.length) encolar(resto.map(function (t) { return { t: t }; }));
          else if (!sonando) escuchar();
        });
        sondeo = setInterval(function () { leerVivo(mio); }, 500);
      }).catch(function (e) {
        if (!vivo || mio !== turno) return;
        if (e.status === 422) { escuchar(); return; }   // no había voz (o solo lo que Whisper inventa): se sigue escuchando
        poner('pausa', e.message);
      });
    }

    /* Lo que va escribiendo mientras trabaja (entre herramientas): se lee en voz alta apenas aparece. */
    function leerVivo(mio) {
      if (!vivo || mio !== turno || !esperando) return;
      var pasos = (App.Agente.vivo && App.Agente.vivo(a.id)) || [];
      if (pasos.length < visto) visto = 0;   // empezó otra corrida
      var nuevos = [];
      for (; visto < pasos.length; visto++) {
        var p = pasos[visto];
        if (p && p.t === 'texto' && p.c && p.c.trim()) { dichos.push(p.c); nuevos = nuevos.concat(frases(p.c)); }
      }
      if (nuevos.length) encolar(nuevos.map(function (t) { return { t: t }; }));
    }

    /* La cola de lo que tiene que decir: `{t}` (se pide la voz) o `{url}` (ya pedida, p. ej. un relleno). */
    function encolar(items) {
      items.forEach(function (x) { cola.push(x); });
      pedirAdelante();
      if (!sonando) tocarSiguiente();
    }
    function pedirAdelante() {
      for (var i = 0; i < Math.min(2, cola.length); i++) {
        var x = cola[i];
        if (!x.p) x.p = x.url ? Promise.resolve(x.url) : hablar(x.t);
      }
    }
    function tocarSiguiente() {
      if (!vivo) return;
      if (!cola.length) {
        sonando = false; audio = null; ultimoSonido = Date.now();
        if (esperando) { soltarGrab(); poner('pensando', a.nombre + ' sigue con esto…'); }
        else if (estado === 'hablando') escuchar();
        return;
      }
      var x = cola.shift(), mio = turno;
      pedirAdelante();
      sonando = true;
      if (estado !== 'hablando') { poner('hablando', a.nombre + ' te está hablando…'); detectar(); }
      x.p.then(function (url) {
        if (!vivo || mio !== turno || !sonando) return;
        var este = audio = new Audio(url);
        var fin = function () { if (audio === este) { audio = null; tocarSiguiente(); } };
        este.onended = fin; este.onerror = fin;
        este.play().catch(function () { if (audio === este) { pararAudio(); soltarGrab(); poner('pausa', 'El navegador no dejó reproducir el audio. Tocá «Seguir».'); } });
      }).catch(function (e) { if (vivo && mio === turno) { pararAudio(); cola = []; soltarGrab(); poner('pausa', e.message); } });
    }
    /* Mientras habla, se sigue escuchando por si la interrumpís. */
    function detectar() {
      soltarGrab();
      var mio = turno, det = App.Grabadora.crear({});
      grab = det;
      det.empezar().then(function () {
        if (grab === det) medir(det, { fuerte: true, alHablar: function () { if (estado === 'hablando' && mio === turno) escuchar(det); } });
      }).catch(function () {});
    }

    function terminar() {
      if (!vivo) return;
      vivo = false;
      turno++;
      clearInterval(vigia); pararSondeo();
      pararAudio(); cola = [];
      soltarGrab();
      if (activa && activa.el === el) { sacar(el, activa.redactar); activa = null; }
    }

    escuchar();
  }

  /* La conversación en vivo con OpenAI Realtime (ver arriba). Usa la misma franja: pelotita, estado y «Cortar». */
  function iniciarVivo(a, redactar) {
    if (activa) activa.terminar();
    var vivo = true, estado = '', pc = null, dc = null, mic = null, ctx = null, cuadro = 0, despegada = 0;
    var hablaElla = false, hablasVos = false, pendientes = 0, respActiva = false, otraRespuesta = false, sondeos = [];
    /* lo que dijo la persona, transcripto por OpenAI (no lo que la voz arma al llamar a la herramienta, que lo reescribe): lo
       dicho desde el último pedido es la nota de voz. `porOir`: audios que ya cortaron y cuya transcripción todavía no llegó. */
    var oido = [], porOir = 0;
    var v = vista(terminar), el = v.el;
    var sal = new Audio(); sal.autoplay = true;
    activa = { a: a, el: el, redactar: redactar, terminar: terminar };
    colocar(el, redactar);

    function poner(e, texto) { estado = e; v.poner(e, texto); }
    function actualizar() {
      if (!vivo || estado === 'pausa') return;
      if (hablaElla) poner('hablando', a.nombre + ' te está hablando…');
      else if (pendientes > 0 && !hablasVos) poner('pensando', a.nombre + ' lo está viendo…');
      else poner('escuchando', 'Te escucho…');
    }
    function enviar(o) { if (dc && dc.readyState === 'open') dc.send(JSON.stringify(o)); }
    /* que hable; si ya está con una respuesta, cuando termine (OpenAI no deja dos a la vez) */
    function pedirRespuesta() {
      if (respActiva) { otraRespuesta = true; return; }
      respActiva = true;
      enviar({ type: 'response.create' });
    }
    function sistema(texto) { enviar({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: texto }] } }); }

    /* la pelotita sigue el volumen del micrófono mientras te escucha */
    function medirMic(st) {
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        var an = ctx.createAnalyser(); an.fftSize = 512;
        ctx.createMediaStreamSource(st).connect(an);
        var buf = new Uint8Array(an.fftSize);
        (function paso() {
          if (!vivo) return;
          an.getByteTimeDomainData(buf);
          var suma = 0; for (var i = 0; i < buf.length; i++) { var x = (buf[i] - 128) / 128; suma += x * x; }
          var n = Math.min(1, Math.sqrt(suma / buf.length) * 2);
          if (estado === 'escuchando') v.nivel(n, hablasVos);
          cuadro = requestAnimationFrame(paso);
        })();
      } catch (e) {}
    }

    /* Lo que pidió la persona va a la charla con la secretaría (como nota de voz); para la persona es la misma que habla, así que
       todo se le cuenta a la voz en primera persona. Si tarda, la voz da UN aviso cortito cada tanto, no un relato: lo que escribió
       y las herramientas que usó desde el último aviso se juntan y se resumen en pocas palabras, recién a PRIMER_AVISO del pedido y
       después cada AVISO_CADA como mucho; si no hubo nada nuevo en SILENCIO_MAX, dice que sigue. Nunca encima de la persona ni de
       una respuesta que ya está sonando. Lo que se resume no se descuenta de la respuesta final (no se leyó tal cual). */
    var PRIMER_AVISO = 12000, AVISO_CADA = 25000, SILENCIO_MAX = 45000;
    function pasar(callId, pedido) {
      pendientes++; actualizar();
      var visto = 0, nuevo = [], inicio = Date.now(), ultimo = 0, avisos = 0;
      function libre() { return !hablaElla && !hablasVos && !respActiva; }
      var sondeo = setInterval(function () {
        if (!vivo) return;
        var pasos = (App.Agente.vivo && App.Agente.vivo(a.id)) || [];
        if (pasos.length < visto) visto = 0;
        for (; visto < pasos.length; visto++) {
          var p = pasos[visto], d = '';
          if (p && p.t === 'texto' && p.c && p.c.trim()) d = 'escribiste: «' + p.c.trim().slice(0, 300) + '»';
          else if (p && p.t === 'herramienta' && App.ChatRico.pasoEnCurso) d = App.ChatRico.pasoEnCurso(p);
          if (d && nuevo.indexOf(d) < 0) nuevo.push(d);
        }
        var ahora = Date.now();
        if (!libre() || ahora - inicio < PRIMER_AVISO) return;
        var desde = ultimo || inicio;
        if (nuevo.length && (!ultimo || ahora - ultimo >= AVISO_CADA)) {
          sistema('Aviso: seguís trabajando. Lo que hiciste desde el último aviso: ' + nuevo.slice(-5).join('; ') + '. Contá solo lo principal, en pocas palabras y sin repetir lo que ya dijiste.');
          nuevo = []; ultimo = ahora; avisos++;
          pedirRespuesta();
        } else if (ahora - desde >= SILENCIO_MAX && avisos < 3) {
          sistema('Aviso: seguís trabajando y no hay nada nuevo. Avisá en pocas palabras que seguís.');
          ultimo = ahora; avisos++;
          pedirRespuesta();
        }
      }, 700);
      sondeos.push(sondeo);
      App.Agente.conversar(a.id, App.Grabadora.MARCA + pedido, function (resp) {
        clearInterval(sondeo);
        pendientes = Math.max(0, pendientes - 1);
        if (!vivo) return;
        var salida = !resp ? { error: 'No pudiste terminar esto. Pedile que lo mire en la charla.' }
          : { lo_que_hiciste: resp.trim() || '(Listo, sin nada para contar.)' };
        enviar({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(salida) } });
        pedirRespuesta();
        actualizar();
      });
    }

    /* la transcripción suele llegar un poco después que la llamada a la herramienta: se espera hasta 3 s; si no llega, va el pedido
       que armó la voz */
    function conLoDicho(callId, pedido) {
      var t0 = Date.now();
      (function esperar() {
        if (!vivo) return;
        if (porOir > 0 && Date.now() - t0 < 3000) { setTimeout(esperar, 100); return; }
        var dicho = oido.join(' ').trim();
        oido = []; porOir = 0;
        pasar(callId, dicho || pedido);
      })();
    }

    function evento(ev) {
      if (!vivo || !ev || !ev.type) return;
      switch (ev.type) {
        case 'input_audio_buffer.speech_started': hablasVos = true; actualizar(); break;
        case 'input_audio_buffer.committed': porOir++; break;
        case 'conversation.item.input_audio_transcription.completed':
          porOir = Math.max(0, porOir - 1);
          if (ev.transcript && ev.transcript.trim()) oido.push(ev.transcript.trim());
          break;
        case 'conversation.item.input_audio_transcription.failed': porOir = Math.max(0, porOir - 1); break;
        case 'input_audio_buffer.speech_stopped': hablasVos = false; tono(RECIBIDO); actualizar(); break;
        case 'response.created': respActiva = true; break;
        case 'response.done':
          respActiva = false;
          if (otraRespuesta) { otraRespuesta = false; pedirRespuesta(); }
          break;
        case 'output_audio_buffer.started': hablaElla = true; actualizar(); break;
        case 'output_audio_buffer.stopped': case 'output_audio_buffer.cleared': hablaElla = false; actualizar(); break;
        case 'response.function_call_arguments.done':
          // `pasar_a_secretaria`: el nombre de antes, por si una sesión vieja sigue abierta
          if (ev.name !== 'trabajar_en_la_oficina' && ev.name !== 'pasar_a_secretaria') break;
          var args = {}; try { args = JSON.parse(ev.arguments || '{}'); } catch (e) {}
          var pedido = String(args.pedido || '').trim();
          if (pedido) conLoDicho(ev.call_id, pedido);
          else { enviar({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: ev.call_id, output: JSON.stringify({ error: 'Faltó el pedido: preguntale a la persona qué necesita.' }) } }); pedirRespuesta(); }
          break;
        case 'error':
          // dos respuestas a la vez: se pide de nuevo cuando termine la que está
          if (ev.error && ev.error.code === 'conversation_already_has_active_response') { otraRespuesta = true; break; }
          if (window.console) console.warn('Realtime:', ev.error && ev.error.message);
          break;
      }
    }

    /* `saludo`: apenas se abre el canal, saluda a quien llama por su nombre (si no, la llamada arranca en silencio y no se nota que conectó) */
    function conectar(clave, saludo) {
      pc = new RTCPeerConnection();
      pc.ontrack = function (e) { sal.srcObject = e.streams[0]; };
      pc.onconnectionstatechange = function () {
        if (vivo && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected'))
          poner('pausa', 'Se cortó la conexión con OpenAI. Tocá «Detener» y volvé a conversar.');
      };
      return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (st) {
        if (!vivo) { st.getTracks().forEach(function (t) { t.stop(); }); return null; }
        mic = st;
        pc.addTrack(st.getTracks()[0], st);
        medirMic(st);
        dc = pc.createDataChannel('oai-events');
        dc.onmessage = function (e) { var ev; try { ev = JSON.parse(e.data); } catch (x) { return; } evento(ev); };
        dc.onopen = function () {
          tono(ESCUCHO); actualizar();
          if (saludo && !respActiva) { respActiva = true; enviar({ type: 'response.create', response: { instructions: saludo } }); }
        };
        return pc.createOffer();
      }).then(function (oferta) {
        if (!oferta || !vivo) return null;
        return pc.setLocalDescription(oferta).then(function () {
          // directo a OpenAI con la clave efímera
          return fetch('https://api.openai.com/v1/realtime/calls', { method: 'POST', body: oferta.sdp, headers: { Authorization: 'Bearer ' + clave, 'Content-Type': 'application/sdp' } });
        });
      }).then(function (res) {
        if (!res || !vivo) return null;
        if (!res.ok) throw new Error('OpenAI no aceptó la conexión (' + res.status + ').');
        return res.text().then(function (sdp) { if (vivo) return pc.setRemoteDescription({ type: 'answer', sdp: sdp }); });
      });
    }

    var vigia = setInterval(function () {
      if (!vivo) return;
      // fuiste a otra charla: se corta
      if (el.isConnected) despegada = 0; else if (++despegada >= 3) terminar();
    }, 300);

    function terminar() {
      if (!vivo) return;
      vivo = false;
      clearInterval(vigia); sondeos.forEach(clearInterval);
      cancelAnimationFrame(cuadro);
      try { if (dc) dc.close(); } catch (e) {}
      try { if (pc) pc.close(); } catch (e) {}
      if (mic) mic.getTracks().forEach(function (t) { t.stop(); });
      try { sal.pause(); sal.srcObject = null; } catch (e) {}
      try { if (ctx) ctx.close(); } catch (e) {}
      if (activa && activa.el === el) { sacar(el, activa.redactar); activa = null; }
    }

    poner('pensando', 'Conectando…');
    App.api.post('/api/voz/vivo', { agente: a.id }).then(function (r) { if (vivo) return conectar(r.clave, r.saludo); })
      .catch(function (e) { if (vivo) poner('pausa', (e && e.message) || 'No pude conectar.'); });
  }

  /* La llamada con GPT-Live (Ajustes › Voz › Llamada en vivo con GPT-Live): escucha y habla a la vez. El navegador arma la oferta de
     WebRTC, el backend la cambia por la respuesta de OpenAI (POST /api/voz/live; la clave no llega acá) y los eventos van por el
     canal `oai-events`. La voz conversa sola; cuando hace falta algo de la oficina avisa con `session.delegation.created`, que no
     trae el pedido: el pedido es lo que dijo la persona desde la delegación anterior (`session.input_transcript.delta`), y va a la
     charla como nota de voz. A la voz se le devuelve con `session.commentary.append` (lo dice, con sus palabras) y
     `session.thinking.append` (lo sabe, sin decirlo): lo que la secretaria va haciendo le llega en silencio (por si le preguntás
     cómo va) y, si tarda, un avance hablado cada tanto; al final, la respuesta. */
  function iniciarLive(a, redactar) {
    if (activa) activa.terminar();
    var vivo = true, estado = '', pc = null, dc = null, mic = null, ctx = null, cuadro = 0, despegada = 0, lista = false, nEv = 0;
    var hablaElla = false, hablasVos = false, tElla = null, tVos = null, pendientes = 0, sondeos = [];
    var llamada = App.uuid();   // el id de esta llamada en la oficina (/api/voz/llamada/*)
    var dicho = '', ultDelta = 0;
    var v = vista(terminar), el = v.el;
    var sal = new Audio(); sal.autoplay = true;
    activa = { a: a, el: el, redactar: redactar, terminar: terminar };
    colocar(el, redactar);

    function poner(e, texto) { estado = e; v.poner(e, texto); }
    function actualizar() {
      if (!vivo || estado === 'pausa' || !lista) return;
      if (hablaElla) poner('hablando', a.nombre + ' te está hablando…');
      else if (pendientes > 0 && !hablasVos) poner('pensando', a.nombre + ' lo está viendo…');
      else poner('escuchando', 'Te escucho…');
    }
    function enviar(o) { o.event_id = 'app_' + (++nEv); if (dc && dc.readyState === 'open') dc.send(JSON.stringify(o)); }
    /* hasta 500 tokens por mensaje: se corta con margen */
    var MAX = 1200;
    function decir(id, texto) { enviar({ type: 'session.commentary.append', delegation_id: id, content: String(texto).slice(0, MAX) }); }
    function saber(id, texto) { enviar({ type: 'session.thinking.append', delegation_id: id, content: String(texto).slice(0, MAX) }); }

    function medirMic(st) {
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        var an = ctx.createAnalyser(); an.fftSize = 512;
        ctx.createMediaStreamSource(st).connect(an);
        var buf = new Uint8Array(an.fftSize);
        (function paso() {
          if (!vivo) return;
          an.getByteTimeDomainData(buf);
          var suma = 0; for (var i = 0; i < buf.length; i++) { var x = (buf[i] - 128) / 128; suma += x * x; }
          var n = Math.min(1, Math.sqrt(suma / buf.length) * 2);
          if (estado === 'escuchando') v.nivel(n, hablasVos);
          cuadro = requestAnimationFrame(paso);
        })();
      } catch (e) {}
    }

    /* la delegación llega mientras todavía se transcribe lo último que dijiste: se espera a que no llegue texto por 0,7 s (3 s máx.) */
    function delegar(id) {
      var t0 = Date.now();
      pendientes++; actualizar();
      (function esperar() {
        if (!vivo) return;
        var ahora = Date.now();
        if (ahora - t0 < 3000 && (ahora - ultDelta < 700 || (!dicho.trim() && ahora - t0 < 1500))) { setTimeout(esperar, 100); return; }
        var pedido = dicho.replace(/\s+/g, ' ').trim();
        dicho = '';
        if (!pedido) { pendientes = Math.max(0, pendientes - 1); decir(id, 'No llegué a entender el pedido. Pedile que lo repita.'); actualizar(); return; }
        trabajar(id, pedido);
      })();
    }
    /* El pedido lo trabaja la oficina (backend/src/voz-llamada.ts, lo mismo que usa la app de Android): acá se le pasa y se
       devuelve por el canal lo que va mandando. Los avances en voz alta esperan a que nadie esté hablando. */
    function trabajar(id, pedido) {
      var s = App.Agente.sesionVoz ? App.Agente.sesionVoz(a.id) : {};
      App.api.post('/api/voz/llamada/pedido', { llamada: llamada, agente: a.id, delegacion: id, pedido: pedido, session: s.sesion, eleccion: s.eleccion })
        .then(function () { if (App.Actividad) setTimeout(App.Actividad.ya, 300); escucharOficina(); })
        .catch(function (e) {
          pendientes = Math.max(0, pendientes - 1);
          if (vivo) decir(id, 'No pude pasarle esto a la oficina' + (e && e.message ? ': ' + e.message : '') + '.');
          actualizar();
        });
    }
    var esperandoOficina = false, desdeOficina = 0, enEspera = [];
    function escucharOficina() {
      if (esperandoOficina || !vivo) return;
      esperandoOficina = true;
      (function paso() {
        if (!vivo) { esperandoOficina = false; return; }
        App.api.get('/api/voz/llamada/esperar', { llamada: llamada, desde: desdeOficina }).then(function (r) {
          desdeOficina = r.ultimo || desdeOficina;
          (r.mensajes || []).forEach(recibir);
          if (pendientes > 0 || enEspera.length) setTimeout(paso, 0); else esperandoOficina = false;
        }, function (e) {
          if (e && e.status === 404) { esperandoOficina = false; return; }
          setTimeout(paso, 2000);
        });
      })();
    }
    function recibir(m) {
      if (!vivo || !m || !m.delegacion) return;
      if (m.tipo === 'saber') saber(m.delegacion, m.texto);
      else if (m.avance) { enEspera = enEspera.filter(function (x) { return x.delegacion !== m.delegacion; }); enEspera.push(m); soltarAvances(); }
      else {
        enEspera = enEspera.filter(function (x) { return x.delegacion !== m.delegacion; });
        decir(m.delegacion, m.texto);
      }
      if (m.fin) {
        pendientes = Math.max(0, pendientes - 1);
        if (App.Nav) App.Nav.refrescar();
      }
      actualizar();
    }
    var tAvances = null;
    function soltarAvances() {
      clearTimeout(tAvances);
      if (!vivo || !enEspera.length) return;
      if (hablaElla || hablasVos) { tAvances = setTimeout(soltarAvances, 300); return; }
      var m = enEspera.shift();
      decir(m.delegacion, m.texto);
      if (enEspera.length) tAvances = setTimeout(soltarAvances, 300);
    }

    function evento(ev) {
      if (!vivo || !ev || !ev.type) return;
      switch (ev.type) {
        case 'session.started': case 'session.resumed':
          if (!lista) { lista = true; tono(ESCUCHO); }
          actualizar(); break;
        case 'session.input_transcript.delta':
          dicho += ev.delta || ''; ultDelta = Date.now();
          if (!hablasVos) { hablasVos = true; actualizar(); }
          clearTimeout(tVos); tVos = setTimeout(function () { hablasVos = false; actualizar(); }, 900);
          break;
        case 'session.output_transcript.delta':
          if (!hablaElla) { hablaElla = true; actualizar(); }
          clearTimeout(tElla); tElla = setTimeout(function () { hablaElla = false; actualizar(); }, 1200);
          break;
        case 'session.delegation.created':
          if (ev.delegation && ev.delegation.id) delegar(ev.delegation.id);
          break;
        case 'session.closed':
          if (ev.reason && ev.reason !== 'close_requested') poner('pausa', ev.reason === 'expired' ? 'La llamada llegó a su límite de tiempo. Tocá «Detener» y volvé a conversar.' : 'OpenAI cortó la llamada. Tocá «Detener» y volvé a conversar.');
          break;
        case 'error':
          if (window.console) console.warn('GPT-Live:', ev.error && (ev.error.code || '') + ' ' + (ev.error.message || ''));
          break;
      }
    }

    /* la oferta va completa (con los candidatos ICE): se espera a que termine de juntarlos, 4 s como mucho */
    function ofertaCompleta() {
      return new Promise(function (ok) {
        if (pc.iceGatheringState === 'complete') { ok(); return; }
        var t = setTimeout(ok, 4000);
        pc.addEventListener('icegatheringstatechange', function () { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
      });
    }
    function conectar() {
      pc = new RTCPeerConnection();
      pc.ontrack = function (e) { sal.srcObject = e.streams[0]; };
      pc.onconnectionstatechange = function () {
        if (vivo && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected'))
          poner('pausa', 'Se cortó la conexión con OpenAI. Tocá «Detener» y volvé a conversar.');
      };
      return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (st) {
        if (!vivo) { st.getTracks().forEach(function (t) { t.stop(); }); return null; }
        mic = st;
        pc.addTrack(st.getTracks()[0], st);
        medirMic(st);
        dc = pc.createDataChannel('oai-events');
        dc.onmessage = function (e) { var ev; try { ev = JSON.parse(e.data); } catch (x) { return; } evento(ev); };
        return pc.createOffer();
      }).then(function (oferta) {
        if (!oferta || !vivo) return null;
        return pc.setLocalDescription(oferta).then(ofertaCompleta).then(function () {
          if (!vivo) return null;
          return App.api.post('/api/voz/live', { agente: a.id, sdp: pc.localDescription.sdp });
        });
      }).then(function (r) {
        if (!r || !vivo) return null;
        return pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
      });
    }

    var vigia = setInterval(function () {
      if (!vivo) return;
      if (el.isConnected) despegada = 0; else if (++despegada >= 3) terminar();
    }, 300);

    function terminar() {
      if (!vivo) return;
      vivo = false;
      clearInterval(vigia); sondeos.forEach(clearInterval); clearTimeout(tVos); clearTimeout(tElla); clearTimeout(tAvances);
      cancelAnimationFrame(cuadro);
      // la oficina deja de mandar avances; lo que la secretaria está haciendo sigue en la charla
      App.api.post('/api/voz/llamada/colgar', { llamada: llamada }).catch(function () {});
      // que OpenAI cierre la sesión (deja de cobrar) antes de soltar la conexión
      try { if (dc && dc.readyState === 'open') dc.send(JSON.stringify({ type: 'session.close', event_id: 'app_cerrar' })); } catch (e) {}
      var c = dc, p = pc;
      setTimeout(function () { try { if (c) c.close(); } catch (e) {} try { if (p) p.close(); } catch (e) {} }, 400);
      if (mic) mic.getTracks().forEach(function (t) { t.stop(); });
      try { sal.pause(); sal.srcObject = null; } catch (e) {}
      try { if (ctx) ctx.close(); } catch (e) {}
      if (activa && activa.el === el) { sacar(el, activa.redactar); activa = null; }
    }

    poner('pensando', 'Conectando…');
    conectar().catch(function (e) { if (vivo) poner('pausa', (e && e.message) || 'No pude conectar.'); });
  }

  /* La llamada con Gemini Live (Ajustes › Voz › Llamada en vivo con Gemini; App.GeminiVivo): escucha y habla, y la interrumpís
     hablándole encima. El backend da un token efímero con la sesión fija (POST /api/voz/gemini) y el navegador abre el WebSocket
     directo a Google. Cuando hace falta algo de la oficina, la voz llama a `trabajar_en_la_oficina` (sin bloquearse: sigue
     charlando) y el pedido, lo que dijo la persona desde el último pedido, lo trabaja la oficina como con GPT-Live
     (backend/src/voz-llamada.ts). Lo que va haciendo le llega en silencio (`clientContent` sin cerrar el turno: lo sabe por si le
     preguntás), un avance hablado si tarda (solo con nadie hablando) y, al final, el resultado como respuesta de la herramienta.
     La conexión dura ~10 minutos: con `goAway` (o un corte) se reabre con el último `handle` de la sesión y sigue la misma charla. */
  var MARCA_OFICINA = '[Aviso de la oficina]';
  function iniciarGemini(a, redactar) {
    if (activa) activa.terminar();
    var vivo = true, estado = '', conexion = null, mic = null, parl = null, despegada = 0, lista = false;
    var hablasVos = false, tVos = null, pendientes = 0, handle = '', reconectando = false;
    var llamada = App.uuid();
    var dicho = '';
    var porCerrar = {};   // id → nombre de las llamadas a la herramienta que esperan su resultado (las canceladas no están)
    var v = vista(terminar), el = v.el;
    activa = { a: a, el: el, redactar: redactar, terminar: terminar };
    colocar(el, redactar);

    function poner(e, texto) { estado = e; v.poner(e, texto); }
    function hablaElla() { return !!(parl && parl.hablando()); }
    function actualizar() {
      if (!vivo || estado === 'pausa' || !lista) return;
      if (hablaElla()) poner('hablando', a.nombre + ' te está hablando…');
      else if (pendientes > 0 && !hablasVos) poner('pensando', a.nombre + ' lo está viendo…');
      else poner('escuchando', 'Te escucho…');
    }
    function enviar(o) { if (conexion) conexion.enviar(o); }
    /* Algo de la oficina, en la conversación: `hablar` = que lo cuente (cierra el turno); si no, solo lo sabe. Un `clientContent`
       corta lo que Gemini esté generando, así que espera a que nadie hable; lo que solo tiene que saber se junta en uno. */
    var porContar = [], porSaber = [], tContexto = null, generando = false;
    function contexto(texto, hablar) {
      if (!texto) return;
      if (hablar) porContar.push(texto); else { porSaber.push(texto); porSaber = porSaber.slice(-4); }
      soltarContexto();
    }
    function soltarContexto() {
      clearTimeout(tContexto);
      if (!vivo || (!porContar.length && !porSaber.length)) return;
      if (generando || hablaElla() || hablasVos || !conexion) { tContexto = setTimeout(soltarContexto, 400); return; }
      var hablar = porContar.length > 0;
      var texto = porSaber.concat(porContar).join(' ');
      porSaber = []; porContar = [];
      enviar({ clientContent: { turns: [{ role: 'user', parts: [{ text: MARCA_OFICINA + ' ' + texto + (hablar ? ' Contalo en una frase corta.' : '') }] }], turnComplete: hablar } });
    }

    /* El pedido va a la oficina (lo mismo que GPT-Live y la app de Android) y lo que manda vuelve a la voz. */
    function trabajar(id, nombre, pedido) {
      pendientes++; actualizar();
      porCerrar[id] = nombre;
      var s = App.Agente.sesionVoz ? App.Agente.sesionVoz(a.id) : {};
      App.api.post('/api/voz/llamada/pedido', { llamada: llamada, agente: a.id, delegacion: id, pedido: pedido, session: s.sesion, eleccion: s.eleccion })
        .then(function () { if (App.Actividad) setTimeout(App.Actividad.ya, 300); escucharOficina(); })
        .catch(function (e) {
          pendientes = Math.max(0, pendientes - 1);
          if (vivo) responder(id, { error: 'No pude pasarle esto a la oficina' + (e && e.message ? ': ' + e.message : '') + '.' });
          actualizar();
        });
    }
    /* el resultado como respuesta de la herramienta; si la llamada se canceló (la interrumpieron), como aviso que cuenta */
    function responder(id, salida) {
      var nombre = porCerrar[id];
      delete porCerrar[id];
      if (nombre) enviar({ toolResponse: { functionResponses: [{ id: id, name: nombre, response: Object.assign(salida, { scheduling: 'WHEN_IDLE' }) }] } });
      else contexto(salida.lo_que_hiciste || salida.error || '', true);
    }
    var esperandoOficina = false, desdeOficina = 0;
    function escucharOficina() {
      if (esperandoOficina || !vivo) return;
      esperandoOficina = true;
      (function paso() {
        if (!vivo) { esperandoOficina = false; return; }
        App.api.get('/api/voz/llamada/esperar', { llamada: llamada, desde: desdeOficina }).then(function (r) {
          desdeOficina = r.ultimo || desdeOficina;
          (r.mensajes || []).forEach(recibir);
          if (pendientes > 0) setTimeout(paso, 0); else esperandoOficina = false;
        }, function (e) {
          if (e && e.status === 404) { esperandoOficina = false; return; }
          setTimeout(paso, 2000);
        });
      })();
    }
    function recibir(m) {
      if (!vivo || !m || !m.delegacion) return;
      if (m.fin) {
        pendientes = Math.max(0, pendientes - 1);
        var ok = /^Terminé\./.test(m.texto);
        responder(m.delegacion, ok ? { lo_que_hiciste: m.texto.replace(/^Terminé\.\s*(Resultado:\s*)?/, '') } : { error: m.texto });
        if (App.Nav) App.Nav.refrescar();
      } else if (m.tipo === 'saber') contexto(m.texto, false);
      else if (m.avance) { porContar = porContar.filter(function (x) { return !/^Sigo con eso/.test(x); }); contexto(m.texto, true); }
      else contexto(m.texto, true);
      actualizar();
    }

    function mensaje(m) {
      if (!vivo) return;
      var sc = m.serverContent;
      if (sc) {
        if (sc.interrupted && parl) parl.vaciar();
        if (sc.modelTurn) generando = true;
        if (sc.turnComplete || sc.interrupted || sc.generationComplete) generando = false;
        if (sc.inputTranscription && sc.inputTranscription.text) {
          dicho += sc.inputTranscription.text;
          if (!hablasVos) { hablasVos = true; actualizar(); }
          clearTimeout(tVos); tVos = setTimeout(function () { hablasVos = false; actualizar(); }, 900);
        }
        var partes = (sc.modelTurn && sc.modelTurn.parts) || [];
        partes.forEach(function (p) {
          if (p.inlineData && p.inlineData.data && /^audio\//.test(p.inlineData.mimeType || 'audio/pcm')) parl.tocar(p.inlineData.data, App.GeminiVivo.frecuencia(p.inlineData.mimeType));
        });
      }
      if (m.toolCall && m.toolCall.functionCalls) {
        m.toolCall.functionCalls.forEach(function (fc) {
          if (fc.name !== 'trabajar_en_la_oficina') {
            enviar({ toolResponse: { functionResponses: [{ id: fc.id, name: fc.name, response: { error: 'Esa herramienta no existe.' } }] } });
            return;
          }
          // lo que dijo la persona (lo que la voz arma al llamar a la herramienta lo reescribe); si no se oyó nada, lo de la voz
          var pedido = dicho.replace(/\s+/g, ' ').trim() || String((fc.args && fc.args.pedido) || '').trim();
          dicho = '';
          if (!pedido) { enviar({ toolResponse: { functionResponses: [{ id: fc.id, name: fc.name, response: { error: 'Faltó el pedido: preguntale qué necesita.' } }] } }); return; }
          trabajar(fc.id, fc.name, pedido);
        });
      }
      // la interrumpieron mientras pedía algo: el pedido sigue en la oficina, y el resultado llega como aviso
      if (m.toolCallCancellation && m.toolCallCancellation.ids) m.toolCallCancellation.ids.forEach(function (id) { delete porCerrar[id]; });
      if (m.sessionResumptionUpdate && m.sessionResumptionUpdate.resumable && m.sessionResumptionUpdate.newHandle) handle = m.sessionResumptionUpdate.newHandle;
      if (m.goAway) reconectar();
      actualizar();
    }

    /* se corta la conexión (cada ~10 minutos, o la red): se abre otra con el último handle y sigue la misma charla */
    function reconectar() {
      if (!vivo || reconectando) return;
      if (!handle) { poner('pausa', 'Se cortó la llamada con Gemini. Tocá «Detener» y volvé a conversar.'); return; }
      reconectando = true;
      var vieja = conexion; conexion = null;
      abrir().then(function () { reconectando = false; try { if (vieja) vieja.cerrar(); } catch (e) {} },
        function () { reconectando = false; if (vivo) poner('pausa', 'Se cortó la llamada con Gemini. Tocá «Detener» y volvé a conversar.'); });
    }
    function abrir() {
      return App.api.post('/api/voz/gemini', handle ? { agente: a.id, handle: handle } : { agente: a.id }).then(function (r) {
        if (!vivo) return null;
        return App.GeminiVivo.conectar(r, mensaje, function () { if (vivo && !reconectando) reconectar(); }).then(function (c) {
          // al atender (no al reconectar: ahí no viene `saludo`), saluda a quien llama por su nombre, para que se note que conectó
          if (c && vivo && r.saludo) c.enviar({ clientContent: { turns: [{ role: 'user', parts: [{ text: r.saludo }] }], turnComplete: true } });
          return c;
        });
      }).then(function (c) { if (c) { if (!vivo) c.cerrar(); else conexion = c; } });
    }

    var vigia = setInterval(function () {
      if (!vivo) return;
      if (el.isConnected) despegada = 0; else if (++despegada >= 3) terminar();
    }, 300);

    function terminar() {
      if (!vivo) return;
      vivo = false;
      clearInterval(vigia); clearTimeout(tVos); clearTimeout(tContexto);
      App.api.post('/api/voz/llamada/colgar', { llamada: llamada }).catch(function () {});
      try { if (conexion) conexion.cerrar(); } catch (e) {}
      try { if (mic) mic.cerrar(); } catch (e) {}
      try { if (parl) parl.cerrar(); } catch (e) {}
      if (activa && activa.el === el) { sacar(el, activa.redactar); activa = null; }
    }

    poner('pensando', 'Conectando…');
    parl = App.GeminiVivo.parlante(function () { actualizar(); });
    abrir().then(function () {
      if (!vivo) return null;
      return App.GeminiVivo.microfono(function (b64) {
        if (conexion) conexion.enviar({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } });
      }, function (n) { if (estado === 'escuchando') v.nivel(n, hablasVos); });
    }).then(function (m) {
      if (!m) return;
      if (!vivo) { m.cerrar(); return; }
      mic = m; lista = true; tono(ESCUCHO); actualizar();
    }).catch(function (e) { if (vivo) poner('pausa', (e && e.message) || 'No pude conectar.'); });
  }

  /* para manejarla desde afuera (la isla): arrancar con la secretaría en el campo de Hablar, cortar, interrumpir */
  function desdeAfuera(a, redactar) {
    if (vozLista()) { arrancar(a, redactar); return true; }
    return false;
  }
  function interrumpir() {
    var b = activa && activa.el.querySelector('.conv-seguir');
    if (b && !b.classList.contains('oculto')) { b.click(); return true; }
    return false;
  }

  return { boton: boton, montar: montar, frases: frases, restante: restante,
    arrancar: desdeAfuera, terminar: function () { if (activa) activa.terminar(); }, interrumpir: interrumpir,
    activa: function () { return !!activa; },
    /* el estado de ahora, para quien recién empieza a escuchar */
    estado: function () { return activa ? { estado: activa.el.dataset.estado || 'escuchando', interrumpible: !!activa.el.querySelector('.conv-seguir') } : { estado: 'fin' }; },
    alCambiar: function (fn) { oyente = fn; } };
})();
