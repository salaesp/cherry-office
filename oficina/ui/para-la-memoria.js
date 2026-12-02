/* «Para la memoria»: todo lo que espera para entrar a la memoria de la oficina, en una hoja, para LEERLO antes de decidir.
   En la Bandeja es una sola fila («Para la memoria · Leer», parte.js). Adentro, dos orígenes:
   - De la secretaría: los temas y fichas de su memoria privada que sugiere compartir (secretaria-memoria.ts). Tocar uno
     abre por qué lo sugiere, lo que pasaría a la oficina (un resumen en una línea) y lo que ella sabe entero; «Compartir»
     y, en «⋯», «Ahora no». También los hechos sueltos que ella propone de sus fuentes (WhatsApp, mails…) al revisarlas
     (memoria_para_oficina: viven con los de las charlas, con origen «secretaria» y la fuente): «Anotó de sus fuentes».
   - De las charlas: lo que se propone recordar de las charlas con los agentes (aprendizajes-charla.ts; también como
     tarjeta «Para recordar» en la charla). Agrupado por agente; tocar uno abre el hecho, de qué charla salió y «Ver la
     charla»; «Sumar» y, en «⋯», «Descartar». En el «⋯» de cada agente, todas las de ese agente.
   - De afuera: lo que anotaron los Claude de otras compus (memoria-externa.ts), agrupado por tema. Tocar una abre el texto
     entero; «Sumar» y, en «⋯», «Descartar». En el «⋯» de cada tema, sumar o descartar todas las del tema.
   Las filas son las de siempre (App.fila); al resolver algo la hoja se vuelve a cargar y, al cerrarla, la Bandeja se repinta.
   API: GET /api/secretaria/memoria/sugerencias, GET /api/secretaria/memoria/archivo, POST /api/secretaria/memoria/compartir
   y /sugerencia/descartar; GET /api/aprendizajes, POST /api/aprendizajes/:id/sumar|descartar y /lote; GET /api/de-afuera, POST /api/de-afuera/:id/sumar|descartar y /api/de-afuera/lote. */
(function () {
  var h = App.h;
  var api = function () { return App.api; };
  var SEC = '/api/secretaria/memoria';

  /* agrupa por tema (como lo escribió quien anotó, sin distinguir mayúsculas); sin tema al final («va al diario del día») */
  function agrupar(xs) {
    var orden = [], por = {};
    xs.forEach(function (x) {
      var t = (x.tema || '').trim(), k = t.toLocaleLowerCase('es');
      if (!por[k]) { por[k] = { tema: t, items: [] }; orden.push(k); }
      por[k].items.push(x);
    });
    orden.sort(function (a, b) { return a === '' ? 1 : b === '' ? -1 : por[b].items.length - por[a].items.length || a.localeCompare(b, 'es'); });
    return orden.map(function (k) { return por[k]; });
  }
  /* el `.md` de la memoria de la secretaría, legible: sin el comentario de control ni marcas de título */
  function limpio(md) {
    return String(md || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^#+\s*/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  }

  function abrir(alCambiar) {
    var cambio = false;
    var hj = App.hoja({ titulo: 'Para la memoria', ancho: 640, clave: 'para-la-memoria', alCerrar: function () { if (cambio && alCambiar) alCambiar(); } });
    var caja = h('div.afuera');
    App.add(hj.cuerpo, caja);
    App.add(hj.pie, App.acciones([], [App.boton.listo(hj)]));
    caja.appendChild(App.cargando('Trayendo lo que espera…'));

    function cargar() {
      /* sin secretaría (o sin su módulo) esa parte viene vacía y no rompe la de afuera */
      var sec = api().get(SEC + '/sugerencias').then(function (r) { return r.sugerencias || []; }).catch(function () { return []; });
      var charlas = api().get('/api/aprendizajes').then(function (r) { return r.aprendizajes || []; }).catch(function () { return []; });
      var afuera = api().get('/api/de-afuera').then(function (r) { return r.anotaciones || []; });
      return Promise.all([sec, charlas, afuera]).then(function (rs) { dibujar(rs[0], rs[1], rs[2]); })
        .catch(function (e) { App.vaciar(caja).appendChild(App.avisoCaja('error', e.message)); });
    }
    function listo(msg) { return function (r) { cambio = true; if (r && r.error) App.aviso(r.error, true); else App.aviso(msg); return cargar(); }; }

    function dibujar(sugs, todos, xs) {
      App.vaciar(caja);
      var deSec = todos.filter(function (x) { return x.origen === 'secretaria'; });
      var aps = todos.filter(function (x) { return x.origen !== 'secretaria'; });
      if (!sugs.length && !todos.length && !xs.length) {
        caja.appendChild(App.vacio('ok', 'No queda nada para leer', 'Cuando una charla deje algo para recordar, la secretaría sugiera compartir algo o un Claude de afuera anote algo, aparece acá.'));
        return;
      }
      caja.appendChild(h('p.afuera-intro', 'Tocá cada cosa para leerla entera. Nada entra a la memoria de la oficina hasta que lo aprobás.'));
      if (sugs.length || deSec.length) caja.appendChild(h('h3.para-origen', 'De la secretaría'));
      if (deSec.length) caja.appendChild(grupoCharla({ titulo: 'Anotó de sus fuentes', items: deSec }));
      if (sugs.length) {
        caja.appendChild(App.seccion(sugs.length === 1 ? 'Sugiere compartir' : 'Sugiere compartir estos', App.caja(sugs.map(filaSug)), { cuenta: String(sugs.length) }));
      }
      if (aps.length) {
        caja.appendChild(h('h3.para-origen', 'De las charlas'));
        porAgente(aps).forEach(function (g) { caja.appendChild(grupoCharla(g)); });
      }
      if (xs.length) {
        caja.appendChild(h('h3.para-origen', 'De afuera'));
        agrupar(xs).forEach(function (g) { caja.appendChild(grupo(g)); });
      }
    }

    /* ---------- de la secretaría ---------- */
    function filaSug(s) {
      return App.fila({ marca: s.tipo === 'ficha' ? 'personas' : 'chispa', titulo: s.titulo,
        sub: [s.tipo === 'ficha' ? 'Ficha' : 'Tema', s.creada ? App.hace(s.creada) : null].filter(Boolean).join(' · '),
        title: s.motivo, alTocar: function () { verSug(s); } });
    }
    function verSug(s) {
      var p = App.empujar(hj, { titulo: s.titulo, ancho: 560 });
      var todo = h('div.afuera-todo', App.cargando());
      App.add(p.cuerpo, h('div.afuera-ver',
        s.motivo ? h('div', h('div.rot', 'Por qué lo sugiere'), h('p.afuera-txt', s.motivo)) : null,
        h('div', h('div.rot', 'Lo que pasa a la memoria de la oficina'),
          s.resumen ? h('p.afuera-txt', s.resumen) : h('p.afuera-de', 'No hay un resumen todavía.'),
          h('div.afuera-de', 'Va al tema «' + s.titulo + '», como un aporte de la secretaría. Su memoria sigue siendo privada.')),
        h('div', h('div.rot', 'Lo que sabe la secretaría'), todo)));
      api().get(SEC + '/archivo', { ruta: s.ruta }).then(function (r) {
        App.vaciar(todo).appendChild(h('p.afuera-txt.chico', limpio(r.texto) || '(vacío)'));
      }).catch(function () { App.vaciar(todo).appendChild(h('p.afuera-de', 'No pude abrirlo.')); });
      var hacer = function (fn) { return function () { p.cerrar(); fn(); }; };
      var compartir = App.boton.principal(h('button.btn.primario', { type: 'button', disabled: !s.resumen,
        onclick: hacer(function () { api().post(SEC + '/compartir', { ruta: s.ruta }).then(listo('Compartido con la oficina.')).catch(App.fallo); }) }, 'Compartir'));
      App.add(p.pie, App.acciones([], [compartir], { mas: [{ texto: 'Ahora no', icono: 'cerrar',
        accion: hacer(function () { api().post(SEC + '/sugerencia/descartar', { ruta: s.ruta }).then(listo('Queda solo en la memoria de la secretaría.')).catch(App.fallo); }) }] }));
    }

    /* ---------- de las charlas ---------- */
    function porAgente(aps) {
      var orden = [], por = {};
      aps.forEach(function (x) { if (!por[x.agente]) { por[x.agente] = { agente: x.agente, nombre: x.nombre || x.agente, items: [] }; orden.push(x.agente); } por[x.agente].items.push(x); });
      return orden.map(function (k) { return por[k]; });
    }
    function resolverCharla(accion, items) {
      var ids = items.map(function (x) { return x.id; }), n = ids.length;
      var pedido = n === 1 ? api().post('/api/aprendizajes/' + ids[0] + '/' + accion, {}) : api().post('/api/aprendizajes/lote', { accion: accion, ids: ids });
      return pedido.then(listo(accion === 'sumar' ? (n === 1 ? 'Sumado a la memoria.' : App.plural(n, 'sumado', 'sumados') + ' a la memoria.')
        : (n === 1 ? 'Descartado.' : App.plural(n, 'descartado', 'descartados') + '.'))).catch(App.fallo);
    }
    function grupoCharla(g) {
      var n = g.items.length;
      var mas = App.botonMas([
        { texto: n === 1 ? 'Sumarlo' : 'Sumar los ' + n, icono: 'ok', accion: function () { resolverCharla('sumar', g.items); } },
        { texto: n === 1 ? 'Descartarlo' : 'Descartar los ' + n, icono: 'papelera', accion: function () { resolverCharla('descartar', g.items); } }
      ], { titulo: g.titulo ? 'Todo lo que anotó de sus fuentes' : 'Todo lo de las charlas con ' + g.nombre });
      return App.seccion(g.titulo || 'Charlas con ' + g.nombre, App.caja(g.items.map(filaCharla)), { cuenta: String(n), accion: mas });
    }
    function filaCharla(x) {
      var ag = App.agente && App.agente(x.agente);
      return App.fila({ marca: ag || 'chispa', titulo: x.hecho, sub: [x.origen === 'secretaria' ? x.fuente || null : null, x.tema || 'Sin tema', x.creada ? App.hace(x.creada) : null].filter(Boolean).join(' · '),
        title: x.hecho, alTocar: function () { verCharla(x); } });
    }
    function verCharla(x) {
      var p = App.empujar(hj, { titulo: 'Para recordar', ancho: 520 });
      var destino = x.tema ? 'Va al tema «' + x.tema + '»' : 'Sin tema: va al diario del día';
      var irCharla = App.Agente && App.Agente.abrirSesion ? h('button.enlace', { type: 'button', onclick: function () { hj.cerrar(); App.Agente.abrirSesion(x.agente, x.sid); } }, 'Ver la charla') : null;
      var deSec = x.origen === 'secretaria';
      App.add(p.cuerpo, h('div.afuera-ver',
        h('p.afuera-txt', x.hecho),
        h('div.afuera-de', [deSec ? 'La secretaría lo leyó en ' + (x.fuente || 'sus fuentes') : 'De la charla con ' + (x.nombre || x.agente), x.creada ? App.hace(x.creada) : null, destino].filter(Boolean).join(' · ')),
        irCharla && !deSec ? h('div', irCharla) : null));
      var hacer = function (accion) { return function () { p.cerrar(); resolverCharla(accion, [x]); }; };
      var sumar = App.boton.principal(h('button.btn.primario', { type: 'button', onclick: hacer('sumar') }, 'Sumar'));
      App.add(p.pie, App.acciones([], [sumar], { mas: [{ texto: 'Descartar', icono: 'papelera', accion: hacer('descartar') }] }));
    }

    /* ---------- de afuera ---------- */
    function resolver(accion, items) {
      var ids = items.map(function (x) { return x.id; }), n = ids.length;
      var pedido = n === 1 ? api().post('/api/de-afuera/' + ids[0] + '/' + accion, {}) : api().post('/api/de-afuera/lote', { accion: accion, ids: ids });
      return pedido.then(listo(accion === 'sumar' ? (n === 1 ? 'Sumada a la memoria.' : App.plural(n, 'sumada', 'sumadas') + ' a la memoria.')
        : (n === 1 ? 'Descartada.' : App.plural(n, 'descartada', 'descartadas') + '.'))).catch(App.fallo);
    }
    function grupo(g) {
      var n = g.items.length, titulo = g.tema || 'Sin tema';
      var mas = App.botonMas([
        { texto: n === 1 ? 'Sumarla' : 'Sumar las ' + n, icono: 'ok', accion: function () { resolver('sumar', g.items); } },
        { texto: n === 1 ? 'Descartarla' : 'Descartar las ' + n, icono: 'papelera', accion: function () {
          App.confirmar(n === 1 ? '¿Descartar esta anotación?' : '¿Descartar las ' + n + ' de «' + titulo + '»?', 'No entran a la memoria y no se pueden recuperar.', 'Descartar', true)
            .then(function (si) { if (si) resolver('descartar', g.items); });
        } }
      ], { titulo: 'Todas las de este tema' });
      return App.seccion(titulo, App.caja(g.items.map(filaAfuera)), { cuenta: String(n), accion: mas, ayuda: g.tema ? null : 'Si las sumás, van al diario del día.' });
    }
    function filaAfuera(x) {
      return App.fila({ marca: 'chispa', titulo: x.texto, sub: [x.dispositivo || 'Otra compu', x.creada ? App.hace(x.creada) : null].filter(Boolean).join(' · '),
        title: x.texto, alTocar: function () { verAfuera(x); } });
    }
    function verAfuera(x) {
      var p = App.empujar(hj, { titulo: 'Anotación', ancho: 520 });
      var destino = x.tema ? 'Va al tema «' + x.tema + '»' : 'Sin tema: va al diario del día';
      App.add(p.cuerpo, h('div.afuera-ver',
        h('p.afuera-txt', x.texto),
        h('div.afuera-de', [x.dispositivo || 'Otra compu', x.creada ? App.hace(x.creada) : null, destino].filter(Boolean).join(' · '))));
      var hacer = function (accion) { return function () { p.cerrar(); resolver(accion, [x]); }; };
      var sumar = App.boton.principal(h('button.btn.primario', { type: 'button', onclick: hacer('sumar') }, 'Sumar'));
      App.add(p.pie, App.acciones([], [sumar], { mas: [{ texto: 'Descartar', icono: 'papelera', accion: hacer('descartar') }] }));
    }

    cargar();
    return hj;
  }

  App.ParaLaMemoria = { abrir: abrir };
})();
