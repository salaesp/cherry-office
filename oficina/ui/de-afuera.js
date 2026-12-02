/* Lo que anotaron los Claude de afuera (backend memoria-externa.ts): una hoja para LEERLO antes de que entre a la memoria.
   En la Bandeja queda una sola fila («N anotaciones de afuera · Leer»); esta hoja las muestra agrupadas por tema, con el
   mismas filas que la Bandeja (el texto en una línea, de qué compu vino y hace cuánto); tocar una abre la anotación
   entera, con «Sumar a la memoria» y, en «⋯», «Descartar». Cada tema: en su «⋯», sumar o descartar todas las del tema. Al resolver una se saca de la lista sin recargar; al cerrar, la Bandeja se
   repinta. API: GET /api/de-afuera, POST /api/de-afuera/:id/sumar|descartar, POST /api/de-afuera/lote {accion, ids}. */
(function () {
  var h = App.h;
  var api = function () { return App.api; };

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

  function abrir(alCambiar) {
    var cambio = false;
    var hj = App.hoja({ titulo: 'Anotaciones de afuera', ancho: 640, clave: 'de-afuera', alCerrar: function () { if (cambio && alCambiar) alCambiar(); } });
    var caja = h('div.afuera');
    App.add(hj.cuerpo, caja);
    App.add(hj.pie, App.acciones([], [App.boton.listo(hj)]));
    caja.appendChild(App.cargando('Trayendo las anotaciones…'));

    function cargar() {
      return api().get('/api/de-afuera').then(function (r) { dibujar(r.anotaciones || []); })
        .catch(function (e) { App.vaciar(caja).appendChild(App.avisoCaja('error', e.message)); });
    }

    function dibujar(xs) {
      App.vaciar(caja);
      if (!xs.length) {
        caja.appendChild(App.vacio('ok', 'No queda nada para leer', 'Cuando un Claude de afuera anote algo para la memoria, aparece acá.'));
        return;
      }
      caja.appendChild(h('p.afuera-intro', 'Lo anotaron tus Claude de otras compus. Tocá una para leerla entera; nada entra a la memoria hasta que la sumás.'));
      agrupar(xs).forEach(function (g) { caja.appendChild(grupo(g, xs)); });
    }

    /* una acción sobre varias (o una): saca lo resuelto de la lista y repinta */
    function resolver(accion, items, xs) {
      var ids = items.map(function (x) { return x.id; });
      var pedido = ids.length === 1 ? api().post('/api/de-afuera/' + ids[0] + '/' + accion, {})
        : api().post('/api/de-afuera/lote', { accion: accion, ids: ids });
      return pedido.then(function (r) {
        cambio = true;
        if (r && r.error) App.aviso(r.error, true);
        else App.aviso(accion === 'sumar' ? (ids.length === 1 ? 'Sumada a la memoria.' : App.plural(ids.length, 'sumada', 'sumadas') + ' a la memoria.')
          : (ids.length === 1 ? 'Descartada.' : App.plural(ids.length, 'descartada', 'descartadas') + '.'));
        return cargar();
      }).catch(App.fallo);
    }

    function grupo(g, xs) {
      var n = g.items.length;
      var titulo = g.tema || 'Sin tema';
      var mas = App.botonMas([
        { texto: n === 1 ? 'Sumarla' : 'Sumar las ' + n, icono: 'ok', accion: function () { resolver('sumar', g.items, xs); } },
        { texto: n === 1 ? 'Descartarla' : 'Descartar las ' + n, icono: 'papelera', accion: function () {
          App.confirmar(n === 1 ? '¿Descartar esta anotación?' : '¿Descartar las ' + n + ' de «' + titulo + '»?', 'No entran a la memoria y no se pueden recuperar.', 'Descartar', true)
            .then(function (si) { if (si) resolver('descartar', g.items, xs); });
        } }
      ], { titulo: 'Todas las de este tema' });
      return App.seccion(titulo, App.caja(g.items.map(function (x) { return item(x, xs); })), {
        cuenta: String(n), accion: mas, ayuda: g.tema ? null : 'Si las sumás, van al diario del día.'
      });
    }

    /* una fila como las de la Bandeja: el texto en una línea, de dónde vino abajo; tocarla abre la anotación entera */
    function item(x, xs) {
      return App.fila({ marca: 'chispa', titulo: x.texto, sub: [x.dispositivo || 'Otra compu', x.creada ? App.hace(x.creada) : null].filter(Boolean).join(' · '),
        title: x.texto, alTocar: function () { ver(x, xs); } });
    }

    /* la anotación entera, para leerla: el texto, una línea de datos y, al pie, «Sumar a la memoria» (y «Descartar» en «⋯») */
    function ver(x, xs) {
      var p = App.empujar(hj, { titulo: 'Anotación', ancho: 520 });
      var destino = x.tema ? 'Va al tema «' + x.tema + '»' : 'Sin tema: va al diario del día';
      App.add(p.cuerpo, h('div.afuera-ver',
        h('p.afuera-txt', x.texto),
        h('div.afuera-de', [x.dispositivo || 'Otra compu', x.creada ? App.hace(x.creada) : null, destino].filter(Boolean).join(' · '))));
      var hacer = function (accion) { return function () { p.cerrar(); resolver(accion, [x], xs); }; };
      var sumar = App.boton.principal(h('button.btn.primario', { type: 'button', onclick: hacer('sumar') }, 'Sumar'));
      App.add(p.pie, App.acciones([], [sumar], { mas: [{ texto: 'Descartar', icono: 'papelera', accion: hacer('descartar') }] }));
    }

    cargar();
    return hj;
  }

  App.DeAfuera = { abrir: abrir };
})();
