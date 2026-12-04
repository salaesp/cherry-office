/* Modo conversación con la secretaría (issue #69): un ida y vuelta por voz, manos libres. Hablás → cuando te callás se pasa a
   texto (Ajustes › Voz › Transcripción) → le llega a la secretaría como nota de voz en la charla → su respuesta se lee en voz alta
   (Ajustes › Voz › Voz hablada) → vuelve a escucharte. La secretaría es la de siempre: todo queda escrito en la charla.
   - Escuchar: graba con App.Grabadora y mira el volumen cada 100 ms; arranca a contar cuando hablás y corta tras ~1,3 s de silencio.
     El umbral se ajusta al ruido del lugar (el primer medio segundo).
   - Pensando: si tarda, suena «Dale, ya lo veo.» (se pide una vez al abrir).
   - Hablando: la respuesta se parte en frases y se pide de a una (POST /api/voz/hablar), pidiendo la siguiente mientras suena la
     anterior. Si hablás fuerte mientras te lee (o tocás «Interrumpir»), se calla y te escucha.
   Se abre desde «Conversar» en la charla con la secretaría. */
window.App = window.App || {};
App.Conversacion = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var CHEQUEO = 100;       // ms entre mediciones de volumen
  var SILENCIO = 1300;     // ms callado para dar por terminado lo que dijiste
  var ESPERA_ACUSE = 1500; // ms pensando antes de decir «Dale, ya lo veo.»
  var ACUSE = 'Dale, ya lo veo.';

  function icono() {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '16'); s.setAttribute('height', '16'); s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7'); s.setAttribute('stroke-linecap', 'round');
    s.innerHTML = '<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>';
    return s;
  }
  function vozLista() { var v = App.E && App.E.estado && App.E.estado.voz; return !!(v && v.habla && v.habla.motor !== 'apagada'); }

  /* El botón de la charla con la secretaría. `sesion()` da la charla abierta (null si es nueva). */
  function boton(a, sesion) {
    return h('button.btn.fantasma.chico.redactar-conversar', { type: 'button', title: 'Conversar con ' + a.nombre + ' por voz', onclick: function () {
      if (!vozLista()) {
        App.aviso('Para conversar, elegí con qué habla ' + a.nombre + ' en Ajustes › Voz › Voz hablada.', true);
        App.Ajustes.abrir('voz');
        return;
      }
      abrir(a, sesion());
    } }, icono(), h('span', 'Conversar'));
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

  function hablar(texto) {
    return App.api.post('/api/voz/hablar', { texto: texto }).then(function (r) { return 'data:' + (r.mime || 'audio/mpeg') + ';base64,' + r.audio; });
  }

  function abrir(a, sidInicial) {
    var sid = sidInicial;
    var estado = 'escuchando', vivo = true, grab = null, timer = null, audio = null, acuse = null, turno = 0;
    var cara = App.retratoImg(a, 'conv-cara', 160);
    var rotulo = h('div.conv-estado'), vos = h('div.conv-dijiste'), ella = h('div.conv-dice');
    var interrumpir = h('button.btn.chico', { type: 'button', onclick: function () { if (estado === 'hablando') escuchar(); else if (estado === 'pausa') escuchar(); } }, 'Interrumpir');
    var cortar = h('button.btn.peligro.chico', { type: 'button', onclick: function () { hj.cerrar(); } }, 'Cortar');
    var hj = App.hoja({ titulo: 'Conversación con ' + a.nombre, ancho: 440, sinPie: true, clase: 'conversacion', alCerrar: terminar });
    App.add(hj.cuerpo, h('div.conv', h('div.conv-anillo', cara), rotulo, vos, ella, h('div.acciones.conv-acciones', interrumpir, cortar),
      h('div.ayuda.conv-ayuda', 'Hablá cuando quieras: cuando te callás, se lo paso a ' + a.nombre + '. Todo queda en la charla.')));
    // «Dale, ya lo veo.» con la misma voz, pedido una sola vez
    hablar(ACUSE).then(function (u) { acuse = u; }).catch(function () {});

    function poner(e, texto) {
      estado = e;
      hj.el.dataset.estado = e;
      rotulo.textContent = texto;
      interrumpir.textContent = e === 'pausa' ? 'Seguir' : 'Interrumpir';
      interrumpir.classList.toggle('oculto', e !== 'hablando' && e !== 'pausa');
    }
    function pararAudio() { if (audio) { try { audio.pause(); } catch (e) {} audio = null; } }
    function soltarGrab() { clearInterval(timer); timer = null; if (grab) { try { grab.cancelar(); } catch (e) {} grab = null; } }

    /* Mide el volumen de `g` y llama a `alHablar()` cuando empezás a hablar y a `alCallar()` tras el silencio. `fuerte`: para
       interrumpir mientras suena su voz (umbral más alto y sostenido, por el eco de los parlantes). */
    function medir(g, op) {
      // `yaHablo`: venías hablando (interrumpiste): no se calibra con tu voz, se usa un piso fijo
      var inicio = op.yaHablo ? 0 : Date.now(), piso = op.yaHablo ? 0.04 : 0, n = 0, hablo = !!op.yaHablo, ultimaVoz = Date.now(), seguidas = 0;
      clearInterval(timer);
      timer = setInterval(function () {
        if (!vivo || grab !== g) return;
        var v = g.nivel(), ahora = Date.now();
        if (ahora - inicio < 500) { piso = (piso * n + v) / (++n); return; }
        var umbral = op.fuerte ? Math.max(0.35, piso * 5) : Math.max(0.1, piso * 2.5);
        if (v > umbral) {
          seguidas++;
          if (!hablo && seguidas >= (op.fuerte ? 3 : 1)) { hablo = true; if (op.alHablar) op.alHablar(); }
          ultimaVoz = ahora;
        } else seguidas = 0;
        if (hablo && op.alCallar && ahora - ultimaVoz > SILENCIO) op.alCallar();
      }, CHEQUEO);
    }

    /* Escuchar. `g` (opcional): una grabación ya andando (la que detectó que la interrumpiste). */
    function escuchar(g) {
      if (!vivo) return;
      pararAudio();
      turno++;
      poner('escuchando', 'Te escucho…');
      if (g) { seguirEscuchando(g, true); return; }
      soltarGrab();
      var nueva = App.Grabadora.crear({ alTope: function () { if (grab === nueva) terminarTurno(); } });
      grab = nueva;
      nueva.empezar().then(function () { if (grab === nueva) seguirEscuchando(nueva, false); })
        .catch(function (e) { grab = null; poner('pausa', e.message); });
    }
    function seguirEscuchando(g, yaHablo) {
      grab = g;
      medir(g, { yaHablo: yaHablo, alCallar: terminarTurno });
    }

    function terminarTurno() {
      var g = grab;
      if (!g || !vivo) return;
      clearInterval(timer); timer = null; grab = null;
      var wav = g.terminar();
      if (!wav) { escuchar(); return; }
      var mio = ++turno;
      poner('pensando', 'Pasando lo que dijiste a texto…');
      App.Grabadora.transcribir(wav).then(function (texto) {
        if (!vivo || mio !== turno) return;
        texto = String(texto || '').trim();
        if (!texto) { escuchar(); return; }
        vos.textContent = '«' + texto + '»';
        ella.textContent = '';
        poner('pensando', a.nombre + ' está pensando…');
        var acusar = setTimeout(function () {
          if (vivo && mio === turno && estado === 'pensando' && acuse) { audio = new Audio(acuse); audio.play().catch(function () {}); }
        }, ESPERA_ACUSE);
        var listo = function (respuesta) { clearTimeout(acusar); if (vivo && mio === turno) responder(respuesta, mio); };
        var mensaje = App.Grabadora.MARCA + texto;
        if (sid) App.Agente.enviarEn(a.id, sid, mensaje, listo);
        else sid = App.Agente.hablarNueva(a.id, mensaje, function (s, r) { listo(r); });
      }).catch(function (e) { if (vivo && mio === turno) poner('pausa', e.message); });
    }

    /* Leer la respuesta frase por frase; mientras suena, si hablás fuerte, se calla y te escucha. */
    function responder(respuesta, mio) {
      var lista = frases(respuesta);
      if (!lista.length) { poner('pausa', 'No pude responder. Mirá la charla, y tocá «Seguir» para volver a hablar.'); return; }
      ella.textContent = lista.join(' ');
      poner('hablando', a.nombre + ' te está contestando…');
      // mientras habla, se sigue escuchando por si la interrumpís
      soltarGrab();
      var det = App.Grabadora.crear({});
      grab = det;
      det.empezar().then(function () { if (grab === det) medir(det, { fuerte: true, alHablar: function () { if (estado === 'hablando' && mio === turno) escuchar(det); } }); }).catch(function () {});
      var pedidos = [];
      function pedir(i) { if (i < lista.length && !pedidos[i]) pedidos[i] = hablar(lista[i]); return pedidos[i]; }
      function tocar(i) {
        if (!vivo || mio !== turno || estado !== 'hablando') return;
        if (i >= lista.length) { escuchar(); return; }
        pedir(i).then(function (url) {
          if (!vivo || mio !== turno || estado !== 'hablando') return;
          pedir(i + 1);
          pararAudio();
          var este = audio = new Audio(url);
          este.onended = function () { if (audio === este) tocar(i + 1); };
          este.onerror = function () { if (audio === este) tocar(i + 1); };
          este.play().catch(function () { if (audio === este) poner('pausa', 'El navegador no dejó reproducir el audio. Tocá «Seguir».'); });
        }).catch(function (e) { if (vivo && mio === turno) poner('pausa', e.message); });
      }
      tocar(0);
    }

    function terminar() {
      vivo = false;
      turno++;
      pararAudio();
      soltarGrab();
      if (sid && sid !== sidInicial) App.Agente.abrirSesion(a.id, sid);
    }

    escuchar();
  }

  return { boton: boton, abrir: abrir, frases: frases };
})();
