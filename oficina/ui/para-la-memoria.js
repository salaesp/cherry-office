/* «Para la memoria»: todo lo que espera para entrar a la memoria de la oficina, en una hoja, para LEERLO antes de decidir.
   En la Bandeja es una sola fila («Para la memoria · Leer», parte.js). Adentro, dos orígenes:
   - De la secretaría: los temas y fichas de su memoria privada que sugiere compartir (secretaria-memoria.ts). Tocar uno
     abre por qué lo sugiere, lo que pasaría a la oficina (un resumen en una línea) y lo que ella sabe entero; «Compartir»
     y, en «⋯», «Ahora no». También los hechos sueltos que ella propone de sus fuentes (WhatsApp, mails…) al revisarlas
     (memoria_para_oficina: viven con los de las charlas, con origen «secretaria» y la fuente): «Anotó de sus fuentes».
   - De las charlas: lo que se propone recordar de las charlas con los agentes (aprendizajes-charla.ts; también como
     tarjeta «Para recordar» en la charla). Agrupado por agente; cada uno es una tarjeta que se decide AHÍ (sin hoja de
     detalle): el hecho entero, el enlace a la charla («Charla con Clara ↗»; en el celular solo la cara), «Descartar» y
     «Sumar». En el «⋯» de cada agente, todas las de ese agente.
   - De afuera: lo que anotaron los Claude de otras compus (memoria-externa.ts), agrupado por tema. Las mismas tarjetas,
     con la compu de donde vino. En el «⋯» de cada tema, sumar o descartar todas las del tema.
   - Del bibliotecario (memoria.ts, biblioteca.ts): su propuesta de la primera vez, los choques (dos cosas que no coinciden)
     y los documentos que contradicen lo anotado. Antes vivían en Biblioteca › Memoria y Biblioteca › Propuestas.
   - Respuestas para revisar (conocimiento.ts): las que no coinciden entre dos agentes, las vencidas y lo marcado como
     desactualizado; y las sugerencias para el «Sabe de» de cada agente. Antes, Conocimiento › Sugerencias.
   Cada tarjeta se puede corregir antes de sumarla: «⋯ › A un proyecto…» la lleva a uno en curso o a uno nuevo (el que se
   sugirió, otro, o uno que la persona nombra) aunque iba a la memoria o a otro proyecto; «Mejor a la memoria» la deja ahí.
   Lo que el lector ve como parte de algo que todavía no es un proyecto viene con «proyecto nuevo» y «Crear proyecto y sumar».
   Al decidir una tarjeta se pliega a «Sumado al diario · Deshacer» y el pedido sale a los DEMORA ms (o al cerrar la
   hoja): «Deshacer» lo cancela antes de mandarlo, sin que el servidor tenga que deshacer nada.
   Lo demás son las filas de siempre (App.fila); al resolver algo la hoja se vuelve a cargar y, al cerrarla, la Bandeja se repinta.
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

  var DEMORA = 5000;   // lo que dura el «Deshacer» de una tarjeta antes de mandar el pedido

  function abrir(alCambiar) {
    var cambio = false;
    var cola = [];       // decisiones de tarjetas todavía sin mandar: {timer, mandar}
    var hj = App.hoja({ titulo: 'Para la memoria', ancho: 640, clave: 'para-la-memoria', alCerrar: function () {
      mandarCola().then(function () { if (cambio && alCambiar) alCambiar(); });
    } });
    var caja = h('div.afuera');
    App.add(hj.cuerpo, caja);
    App.add(hj.pie, App.acciones([], [App.boton.listo(hj)]));
    caja.appendChild(App.cargando('Trayendo lo que espera…'));

    /* antes de volver a traer, salen las decisiones de tarjetas que esperaban su «Deshacer» (si no, reaparecerían) */
    function cargar() { return mandarCola().then(traer); }
    function traer() {
      /* sin secretaría (o sin su módulo) esa parte viene vacía y no rompe la de afuera */
      var sec = api().get(SEC + '/sugerencias').then(function (r) { return r.sugerencias || []; }).catch(function () { return []; });
      var charlas = api().get('/api/aprendizajes').then(function (r) { return r.aprendizajes || []; }).catch(function () { return []; });
      var afuera = api().get('/api/de-afuera').then(function (r) { return r.anotaciones || []; });
      var nada = function () { return []; };
      var lista = function (ruta, campo, q) { return api().get(ruta, q).then(function (r) { return r[campo] || []; }).catch(nada); };
      var bib = api().get('/api/memoria').then(function (st) {
        return Promise.all([st.propuesta ? api().get('/api/memoria/propuesta').then(function (r) { return r.propuesta; }).catch(function () { return null; }) : null,
          lista('/api/memoria/choques', 'choques')]);
      }).catch(function () { return [null, []]; });
      var rv = Promise.all([bib, lista('/api/biblioteca/propuestas', 'propuestas'),
        lista('/api/conocimiento/preguntas', 'preguntas', { estado: 'pendiente' }), lista('/api/conocimiento/preguntas', 'preguntas', { vencidas: '1' }),
        lista('/api/conocimiento/obsoletos', 'obsoletos'), lista('/api/conocimiento/sugerencias', 'sugerencias')]).then(function (x) {
        return { propuesta: x[0][0], choques: x[0][1], docs: x[1], pend: x[2], venc: x[3], obs: x[4], sabe: x[5] };
      });
      return Promise.all([sec, charlas, afuera, rv]).then(function (rs) { dibujar(rs[0], rs[1], rs[2], rs[3]); })
        .catch(function (e) { App.vaciar(caja).appendChild(App.avisoCaja('error', e.message)); });
    }
    function listo(msg) { return function (r) { cambio = true; if (r && r.error) App.aviso(r.error, true); else App.aviso(r && r.aviso ? r.aviso : msg); return cargar(); }; }

    function dibujar(sugs, todos, xs, rv) {
      App.vaciar(caja);
      fichas = []; creando = {};   /* lo que estaba en camino ya se mandó (cargar vacía la cola antes de traer) */
      var deSec = todos.filter(function (x) { return x.origen === 'secretaria'; });
      var aps = todos.filter(function (x) { return x.origen !== 'secretaria'; });
      var nBib = (rv.propuesta ? 1 : 0) + rv.choques.length + rv.docs.length, nResp = rv.pend.length + rv.venc.length + rv.obs.length;
      if (!sugs.length && !todos.length && !xs.length && !nBib && !nResp && !rv.sabe.length) {
        caja.appendChild(App.vacio('ok', 'No queda nada para revisar', 'Lo que quiera entrar a la memoria de la oficina (de las charlas, la secretaría, WhatsApp o un Claude de afuera) y lo que el bibliotecario o los agentes necesiten que decidas aparece acá.'));
        return;
      }
      caja.appendChild(h('p.afuera-intro', 'Nada entra a la memoria de la oficina hasta que lo aprobás.'));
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
      if (nBib) {
        caja.appendChild(h('h3.para-origen', 'Del bibliotecario'));
        caja.appendChild(App.caja([].concat(
          rv.propuesta ? [App.fila({ marca: 'chispa', titulo: 'Cómo ordenar la memoria', sub: 'Su propuesta de la primera vez · nada cambia sin tu OK', alTocar: function () { verPropuesta(rv.propuesta); } })] : [],
          rv.choques.map(function (c) { return App.fila({ marca: 'alerta', titulo: c.temaTitulo || 'Decisiones', sub: 'Dos cosas no coinciden · hoy dice: ' + c.actual, title: c.nuevo, alTocar: function () { verChoque(c); } }); }),
          rv.docs.map(function (d) { return App.fila({ marca: 'libro', titulo: d.titulo || 'Un documento contradice lo anotado', sub: 'Un documento dice otra cosa' + (d.archivo ? ' · ' + App.humano.ruta(d.archivo).corta : ''), alTocar: function () { verDocumento(d); } }); }))));
      }
      if (nResp) {
        caja.appendChild(h('h3.para-origen', 'Respuestas para revisar'));
        caja.appendChild(App.caja([].concat(
          rv.pend.map(function (p) { var c = p.contradice || {}; return App.fila({ marca: 'alerta', titulo: p.pregunta, sub: 'Dos respuestas distintas · ' + [c.agenteNombre, p.agenteNombre].filter(Boolean).join(' y '), alTocar: function () { verNoCoinciden(p); } }); }),
          rv.venc.map(function (p) { return App.fila({ marca: 'reloj', titulo: p.pregunta, sub: 'Venció · respondió ' + (p.agenteNombre || p.agente), alTocar: function () { verVencida(p); } }); }),
          rv.obs.map(function (o) { return App.fila({ marca: 'alerta', titulo: o.titulo || App.humano.ruta(o.ref).corta, sub: 'Marcado como desactualizado' + (o.motivo ? ' · ' + o.motivo : ''), alTocar: function () { verObsoleto(o); } }); }))));
      }
      if (rv.sabe.length) {
        caja.appendChild(h('h3.para-origen', 'Lo que sabe cada agente'));
        caja.appendChild(App.caja(rv.sabe.map(function (x) {
          var agregar = x.tipo === 'agregar';
          return App.fila({ marca: App.agente(x.agente) || 'bombilla', titulo: (agregar ? 'Sumar «' : 'Sacar «') + x.tema + '»',
            sub: (agregar ? 'A lo que sabe ' : 'De lo que sabe ') + x.agenteNombre, alTocar: function () { verSabe(x); } });
        })));
      }
    }

    /* ---------- del bibliotecario ---------- */
    function hecho(p, msg) { return function () { p.cerrar(); cambio = true; if (msg) App.aviso(msg); cargar(); }; }
    function difs(a, b, ta, tb) { return h('div.difs', h('div', h('div.rot', ta), a || '—'), h('div', h('div.rot', tb), b || '—')); }
    function verPropuesta(prop) {
      var p = App.empujar(hj, { titulo: 'Propuesta del bibliotecario', ancho: 640 });
      App.Memoria.propuesta(p.cuerpo, prop, hecho(p), function (d) {
        var hc = App.hoja({ titulo: d.titulo, ancho: 560 });
        App.add(hc.cuerpo, d.cuerpo);
        App.add(hc.pie, App.acciones([], [App.boton.listo(hc)]));
      });
    }
    function verChoque(c) {
      var p = App.empujar(hj, { titulo: c.temaTitulo || 'Para decidir', ancho: 560 });
      App.add(p.cuerpo, h('p.afuera-intro', 'El bibliotecario encontró dos cosas que no coinciden y no sabe cuál vale. Elegí vos.'), App.Memoria.choque(c, hecho(p)));
    }
    function verDocumento(d) {
      var p = App.empujar(hj, { titulo: d.titulo || 'Un documento contradice lo anotado', ancho: 560 });
      App.add(p.cuerpo, h('div.afuera-ver',
        d.sugerencia ? h('p.afuera-txt', d.sugerencia) : null,
        difs(d.actual, d.nuevo, 'Hoy dice', 'Propuesta'),
        d.archivo ? h('div.afuera-de', 'Sale de ' + App.humano.ruta(d.archivo).corta) : null));
      var resolver = function (ok) { return function () { api().post('/api/biblioteca/propuestas/' + encodeURIComponent(d.id), { aceptar: ok }).then(hecho(p, ok ? 'Cambio aplicado.' : 'Propuesta descartada.')).catch(App.fallo); }; };
      App.add(p.pie, App.acciones([], [App.boton.principal(h('button.btn.primario', { type: 'button', onclick: resolver(true) }, 'Aceptar el cambio'))],
        { mas: [{ texto: 'Rechazar', icono: 'cerrar', accion: resolver(false) }] }));
    }

    /* ---------- respuestas para revisar y «Sabe de» ---------- */
    function verNoCoinciden(q) {
      var c = q.contradice || {};
      var p = App.empujar(hj, { titulo: q.pregunta, ancho: 560 });
      App.add(p.cuerpo, h('div.afuera-ver', h('p.afuera-intro', 'Dos agentes contestaron distinto a lo mismo. Elegí cuál vale.'),
        difs(c.respuesta || '(ya no está)', q.respuesta, 'Antes · ' + (c.agenteNombre || ''), 'Ahora · ' + (q.agenteNombre || '') + (q.creada ? ' · ' + App.fecha(q.creada) : ''))));
      var resolver = function (cual) { return function () { api().post('/api/conocimiento/preguntas/' + q.id + '/resolver', { quedarse: cual }).then(hecho(p, 'Listo.')).catch(App.fallo); }; };
      App.add(p.pie, App.acciones([h('button.btn', { type: 'button', onclick: resolver('anterior') }, 'Vale la anterior')],
        [App.boton.principal(h('button.btn.primario', { type: 'button', onclick: resolver('nueva') }, 'Vale la nueva'))],
        { mas: [{ texto: 'Valen las dos', icono: 'ok', accion: resolver('ambas') }] }));
    }
    function verVencida(q) {
      var p = App.empujar(hj, { titulo: q.pregunta, ancho: 560 });
      App.add(p.cuerpo, h('div.afuera-ver', h('p.afuera-txt', q.respuesta),
        h('div.afuera-de', ['Respondió ' + (q.agenteNombre || q.agente), q.creada ? App.fecha(q.creada) : null, 'venció: ¿sigue valiendo?'].filter(Boolean).join(' · '))));
      var seguir = function () { api().post('/api/conocimiento/preguntas/' + q.id + '/confirmar').then(hecho(p, 'Confirmada.')).catch(App.fallo); };
      App.add(p.pie, App.acciones([], [App.boton.principal(h('button.btn.primario', { type: 'button', onclick: seguir }, 'Sigue valiendo'))], { mas: [
        { texto: 'Editarla', icono: 'lapiz', accion: function () { App.Conocimiento.formPregunta(q, hecho(p)); } },
        { texto: 'Borrarla', icono: 'papelera', peligro: true, accion: function () {
          App.confirmar('¿Borrar esta pregunta?', 'Deja de aparecer en las búsquedas de los agentes. Su historial queda guardado.', 'Borrar', true)
            .then(function (si) { if (si) api().del('/api/conocimiento/preguntas/' + q.id).then(hecho(p, 'Borrada.')).catch(App.fallo); });
        } }] }));
    }
    function verObsoleto(o) {
      var p = App.empujar(hj, { titulo: o.titulo || App.humano.ruta(o.ref).corta, ancho: 560 });
      App.add(p.cuerpo, h('div.afuera-ver',
        o.fragmento ? h('p.afuera-txt', String(o.fragmento).replace(/[\[\]]/g, '')) : null,
        h('div.afuera-de', ['Marcado como desactualizado por ' + (o.por ? App.humano.quien(o.por) : 'vos'), o.ts ? App.hace(o.ts) : null, o.motivo ? 'motivo: ' + o.motivo : null].filter(Boolean).join(' · ')),
        h('p.afuera-intro', 'Los agentes lo ven marcado y no se apoyan en él. Si en realidad sigue valiendo, sacale la marca.')));
      var seguir = function () { api().del('/api/conocimiento/obsoleto?ref=' + encodeURIComponent(o.hash)).then(hecho(p, 'Sigue valiendo.')).catch(App.fallo); };
      var mas = App.ChatRico && o.ref ? [{ texto: 'Abrir el archivo', icono: 'abrir', accion: function () { App.ChatRico.abrirArchivo(String(o.ref).split('#')[0]); } }] : null;
      App.add(p.pie, App.acciones([], [App.boton.principal(h('button.btn.primario', { type: 'button', onclick: seguir }, 'Sigue valiendo'))], { mas: mas }));
    }
    function verSabe(x) {
      var agregar = x.tipo === 'agregar';
      var p = App.empujar(hj, { titulo: (agregar ? 'Sumar «' : 'Sacar «') + x.tema + '»', ancho: 520 });
      App.add(p.cuerpo, h('div.afuera-ver', h('p.afuera-txt', agregar
        ? x.agenteNombre + ' respondió ' + x.veces + ' preguntas sobre «' + x.tema + '». ¿Lo sumamos a lo que sabe? Así los colegas lo consultan cuando surja el tema.'
        : 'Hace meses que nadie le pregunta a ' + x.agenteNombre + ' por «' + x.tema + '». ¿Lo sacamos de lo que sabe?')));
      var decidir = function (si) { return function () {
        api().post('/api/conocimiento/sugerencias', { agente: x.agente, tema: x.tema, tipo: x.tipo, aceptar: si }).then(function (r) {
          if (si && r.oficina) App.actualizar(r.oficina);
          hecho(p, si ? (agregar ? 'Sumado a lo que sabe.' : 'Sacado.') : null)();
        }).catch(App.fallo);
      }; };
      App.add(p.pie, App.acciones([], [App.boton.principal(h('button.btn.primario', { type: 'button', onclick: decidir(true) }, agregar ? 'Sumar' : 'Sacar'))],
        { mas: [{ texto: 'Ahora no', icono: 'cerrar', accion: decidir(false) }] }));
    }

    /* ---------- de la secretaría ---------- */
    function filaSug(s) {
      return App.fila({ marca: s.tipo === 'ficha' ? 'personas' : 'chispa', titulo: s.titulo,
        sub: [s.tipo === 'ficha' ? 'Ficha' : 'Tema', s.creada ? App.hace(s.creada) : null, s.proyecto ? 'para el proyecto «' + (s.proyectoTitulo || s.proyecto) + '»' : null].filter(Boolean).join(' · '),
        title: s.motivo, alTocar: function () { verSug(s); } });
    }
    function verSug(s) {
      var p = App.empujar(hj, { titulo: s.titulo, ancho: 560 });
      var todo = h('div.afuera-todo', App.cargando());
      App.add(p.cuerpo, h('div.afuera-ver',
        s.motivo ? h('div', h('div.rot', 'Por qué lo sugiere'), h('p.afuera-txt', s.motivo)) : null,
        h('div', h('div.rot', s.proyecto ? 'Lo que pasa al proyecto' : 'Lo que pasa a la memoria de la oficina'),
          s.resumen ? h('p.afuera-txt', s.resumen) : h('p.afuera-de', 'No hay un resumen todavía.'),
          h('div.afuera-de', s.proyecto ? 'Va a la bitácora del proyecto «' + (s.proyectoTitulo || s.proyecto) + '», como un aporte de la secretaría. Su memoria sigue siendo privada.'
            : 'Va al tema «' + s.titulo + '», como un aporte de la secretaría. Su memoria sigue siendo privada.')),
        h('div', h('div.rot', 'Lo que sabe la secretaría'), todo)));
      api().get(SEC + '/archivo', { ruta: s.ruta }).then(function (r) {
        App.vaciar(todo).appendChild(h('p.afuera-txt.chico', limpio(r.texto) || '(vacío)'));
      }).catch(function () { App.vaciar(todo).appendChild(h('p.afuera-de', 'No pude abrirlo.')); });
      var hacer = function (fn) { return function () { p.cerrar(); fn(); }; };
      var aLaMemoria = hacer(function () { api().post(SEC + '/compartir', { ruta: s.ruta }).then(listo('Compartido con la oficina.')).catch(App.fallo); });
      /* de un proyecto en curso: va a su bitácora; «Compartir con la memoria» queda en el ⋯ */
      var compartir = App.boton.principal(h('button.btn.primario', { type: 'button', disabled: !s.resumen,
        onclick: s.proyecto ? hacer(function () { api().post(SEC + '/compartir', { ruta: s.ruta, proyecto: s.proyecto }).then(listo('Sumado al proyecto «' + (s.proyectoTitulo || s.proyecto) + '».')).catch(App.fallo); }) : aLaMemoria },
        s.proyecto ? 'Sumar al proyecto' : 'Compartir'));
      var mas = [{ texto: 'Ahora no', icono: 'cerrar',
        accion: hacer(function () { api().post(SEC + '/sugerencia/descartar', { ruta: s.ruta }).then(listo('Queda solo en la memoria de la secretaría.')).catch(App.fallo); }) }];
      if (s.proyecto && s.resumen) mas.unshift({ texto: 'Compartir con la memoria', icono: 'libro', accion: aLaMemoria });
      App.add(p.pie, App.acciones([], [compartir], { mas: mas }));
    }

    /* ---------- de las charlas ---------- */
    function porAgente(aps) {
      var orden = [], por = {};
      aps.forEach(function (x) { if (!por[x.agente]) { por[x.agente] = { agente: x.agente, nombre: x.nombre || x.agente, items: [] }; orden.push(x.agente); } por[x.agente].items.push(x); });
      return orden.map(function (k) { return por[k]; });
    }
    /* suelto: lo decidió una tarjeta; no recarga la hoja (la tarjeta ya quedó plegada) y devuelve si salió bien */
    function suelto(pedido) {
      return pedido.then(function (r) {
        if (r && r.error) { App.aviso(r.error, true); return false; }
        if (r && r.aviso) App.aviso(r.aviso);   /* p. ej. su proyecto se cerró mientras esperaba: fue a la memoria */
        cambio = true; return true;
      }).catch(function (e) { App.fallo(e); return false; });
    }
    function resolverCharla(accion, items, uno) {
      var ids = items.map(function (x) { return x.id; }), n = ids.length;
      if (!n) return Promise.resolve();
      var pedido = n === 1 ? api().post('/api/aprendizajes/' + ids[0] + '/' + accion, {}) : api().post('/api/aprendizajes/lote', { accion: accion, ids: ids });
      if (uno) return suelto(pedido);
      var aProy = items.some(function (x) { return x.proyecto || x.proyectoNuevo; });
      return pedido.then(listo(accion === 'sumar' ? (aProy ? (n === 1 ? 'Sumado.' : App.plural(n, 'sumado', 'sumados') + '.') : n === 1 ? 'Sumado a la memoria.' : App.plural(n, 'sumado', 'sumados') + ' a la memoria.')
        : (n === 1 ? 'Descartado.' : App.plural(n, 'descartado', 'descartados') + '.'))).catch(App.fallo);
    }
    function grupoCharla(g) {
      var n = g.items.length;
      var mas = App.botonMas([
        { texto: n === 1 ? 'Sumarlo' : 'Sumar los ' + n, icono: 'ok', accion: function () { mandarCola().then(function () { resolverCharla('sumar', sinDecidir(g.items)); }); } },
        { texto: n === 1 ? 'Descartarlo' : 'Descartar los ' + n, icono: 'papelera', accion: function () { mandarCola().then(function () { resolverCharla('descartar', sinDecidir(g.items)); }); } }
      ], { titulo: g.titulo ? 'Todo lo que anotó de sus fuentes' : 'Todo lo de las charlas con ' + g.nombre });
      return App.seccion(g.titulo || 'Charlas con ' + g.nombre, h('div.recordar-lista', g.items.map(tarjetaCharla)), { cuenta: String(n), accion: mas });
    }
    function tarjetaCharla(x) {
      var deSec = x.origen === 'secretaria', ag = App.agente && App.agente(x.agente);
      var quien = x.nombre || x.agente;
      var cara = ag ? App.retratoImg(ag, 'recordar-cara', 48) : h('span.recordar-cara.ico', App.icono('chispa'));
      var origen = !deSec && x.sid && App.Agente && App.Agente.abrirSesion
        ? h('a.recordar-charla', { href: '#', title: 'Ver la charla con ' + quien, 'aria-label': 'Ver la charla con ' + quien,
            onclick: function (ev) { ev.preventDefault(); hj.cerrar(); App.Agente.abrirSesion(x.agente, x.sid); } },
          cara, h('span.recordar-charla-txt', 'Charla con ' + quien), App.icono('abrir'))
        : h('span.recordar-charla.quieto', cara, h('span.recordar-charla-txt', deSec ? 'Leído en ' + (x.fuente || 'sus fuentes') : 'Charla con ' + quien));
      var mandar = function (accion, destino) {
        if (accion === 'memoria') return suelto(api().post('/api/aprendizajes/' + x.id + '/sumar', { memoria: true }));
        if (accion === 'proyecto') return suelto(api().post('/api/aprendizajes/' + x.id + '/sumar', destino));
        return resolverCharla(accion, [x], true);
      };
      mandar.memoria = true; mandar.proyecto = true;
      return tarjeta(x, x.hecho, origen, mandar);
    }

    /* ---------- de afuera ---------- */
    function resolver(accion, items, uno) {
      var ids = items.map(function (x) { return x.id; }), n = ids.length;
      if (!n) return Promise.resolve();
      var pedido = n === 1 ? api().post('/api/de-afuera/' + ids[0] + '/' + accion, {}) : api().post('/api/de-afuera/lote', { accion: accion, ids: ids });
      if (uno) return suelto(pedido);
      var aProy = items.some(function (x) { return x.proyecto || x.proyectoNuevo; });
      return pedido.then(listo(accion === 'sumar' ? (aProy ? (n === 1 ? 'Sumada.' : App.plural(n, 'sumada', 'sumadas') + '.') : n === 1 ? 'Sumada a la memoria.' : App.plural(n, 'sumada', 'sumadas') + ' a la memoria.')
        : (n === 1 ? 'Descartada.' : App.plural(n, 'descartada', 'descartadas') + '.'))).catch(App.fallo);
    }
    function grupo(g) {
      var n = g.items.length, titulo = g.tema || 'Sin tema';
      var mas = App.botonMas([
        { texto: n === 1 ? 'Sumarla' : 'Sumar las ' + n, icono: 'ok', accion: function () { mandarCola().then(function () { resolver('sumar', sinDecidir(g.items)); }); } },
        { texto: n === 1 ? 'Descartarla' : 'Descartar las ' + n, icono: 'papelera', accion: function () {
          App.confirmar(n === 1 ? '¿Descartar esta anotación?' : '¿Descartar las ' + n + ' de «' + titulo + '»?', 'No entran a la memoria y no se pueden recuperar.', 'Descartar', true)
            .then(function (si) { if (si) mandarCola().then(function () { resolver('descartar', sinDecidir(g.items)); }); });
        } }
      ], { titulo: 'Todas las de este tema' });
      return App.seccion(titulo, h('div.recordar-lista', g.items.map(tarjetaAfuera)), { cuenta: String(n), accion: mas, ayuda: g.tema ? null : 'Si las sumás, van al diario del día.' });
    }
    function tarjetaAfuera(x) {
      var origen = h('span.recordar-charla.quieto', h('span.recordar-cara.ico', App.icono('chispa')), h('span.recordar-charla-txt', x.dispositivo || 'Otra compu'));
      var mandar = function (accion, destino) {
        if (accion === 'memoria') return suelto(api().post('/api/de-afuera/' + x.id + '/sumar', { memoria: true }));
        if (accion === 'proyecto') return suelto(api().post('/api/de-afuera/' + x.id + '/sumar', destino));
        return resolver(accion, [x], true);
      };
      mandar.memoria = true; mandar.proyecto = true;
      return tarjeta(x, x.texto, origen, mandar);
    }

    /* ---------- llevar una tarjeta a un proyecto ---------- */
    /* La hoja de App.Proyectos.elegirDestino, apilada sobre esta: los proyectos en curso o el nombre de uno nuevo. Lo
       sugerido (el proyecto o el nombre nuevo) viene ya puesto. */
    function elegirProyecto(x, alElegir) {
      /* los proyectos nuevos que otra tarjeta de esta hoja ya mandó a crear (todavía en su «Deshacer»): se ofrecen como uno más */
      var enCamino = Object.keys(creando).map(function (k) { return creando[k]; });
      App.Proyectos.elegirDestino({ sobre: hj, proyecto: x.proyecto, nuevo: x.proyectoNuevo, enCamino: enCamino, ayuda: 'Si escribís un nombre, se crea con esto como primera nota.' },
        function (d, tit) { if (d.proyecto) titulos[d.proyecto] = tit; alElegir(d); });
    }

    /* ---------- la tarjeta que se decide en la lista (charlas y de afuera) ---------- */
    function sinDecidir(items) { return items.filter(function (x) { return !x._decidido; }); }
    function mandarCola() {
      var va = cola.splice(0);
      return Promise.all(va.map(function (c) { clearTimeout(c.timer); return c.mandar(); }));
    }
    /* x: el pendiente (con tema y creada); texto: lo que se recuerda; origen: el nodo de dónde salió; mandar(accion, destino?) → promesa */
    function tarjeta(x, texto, origen, mandar) {
      var el = h('div.recordar'), abierta = armar();
      el.appendChild(abierta);
      fichas.push({ x: x, repintar: function () { var nueva = armar(); if (abierta.parentNode === el) el.replaceChild(nueva, abierta); abierta = nueva; } });
      function armar() {
      /* lo de un proyecto va a su bitácora; lo de un proyecto nuevo lo crea al sumar; «Mejor a la memoria» y «A un proyecto…» quedan en el ⋯ */
      var destino = x.proyecto ? 'proyecto «' + (x.proyectoTitulo || x.proyecto) + '»' : x.proyectoNuevo ? 'proyecto nuevo «' + x.proyectoNuevo + '»' : x.tema ? 'tema «' + x.tema + '»' : 'al diario';
      var largo = String(texto || '').length > 320;
      var txt = h('p.recordar-txt' + (largo ? '.cortado' : ''), texto);
      var verTodo = largo ? h('button.enlace.recordar-ver', { type: 'button', onclick: function () { txt.classList.remove('cortado'); verTodo.remove(); } }, 'Ver todo') : null;
      var mas = [];
      if ((x.proyecto || x.proyectoNuevo) && mandar.memoria) mas.push({ texto: 'Mejor a la memoria', icono: 'libro', accion: function () { decidir('memoria'); } });
      if (mandar.proyecto) mas.push({ texto: x.proyecto ? 'A otro proyecto…' : 'A un proyecto…', icono: 'carpeta', accion: function () {
        elegirProyecto(x, function (d) { decidir('proyecto', d); });
      } });
      return h('div.recordar-abierta',
        txt, verTodo,
        h('div.recordar-pie',
          h('div.recordar-info',
            origen,
            h('span.recordar-datos', x.creada ? App.hace(x.creada) : null, h('span.recordar-destino', (x.creada ? ' · ' : '') + destino))),
          h('div.recordar-botones',
            h('button.btn.fantasma', { type: 'button', onclick: function () { decidir('descartar'); } }, 'Descartar'),
            h('button.btn.primario', { type: 'button', onclick: function () { decidir('sumar'); } }, x.proyecto ? 'Sumar al proyecto' : x.proyectoNuevo ? 'Crear proyecto y sumar' : 'Sumar'),
            mas.length ? App.botonMas(mas, { titulo: 'Adónde va' }) : null)));
      }
      function decidir(accion, d) {
        x._decidido = true;
        /* «Sumar» en una tarjeta que otra ya llevó a un proyecto (en esta hoja): va ahí, no a lo que sugirió el lector */
        if (accion === 'sumar' && x._destino) { d = x._destino; accion = 'proyecto'; }
        var va = aDonde(x, accion, d);
        if (va) llevarIguales(x, va);
        var dicho = accion === 'proyecto' ? (d.nuevo ? 'Creado el proyecto «' + d.nuevo + '» y sumado' : 'Sumado al proyecto «' + nombreProyecto(d.proyecto) + '»')
          : accion === 'sumar' && x.proyecto ? 'Sumado al proyecto «' + (x.proyectoTitulo || x.proyecto) + '»'
          : accion === 'sumar' && x.proyectoNuevo ? 'Creado el proyecto «' + x.proyectoNuevo + '» y sumado'
          : accion === 'sumar' || accion === 'memoria' ? (x.tema ? 'Sumado a «' + x.tema + '»' : 'Sumado al diario del día') : 'Descartado';
        var item = { timer: 0, mandar: null };
        var deshacer = h('button.enlace', { type: 'button', onclick: function () {
          clearTimeout(item.timer); var i = cola.indexOf(item); if (i >= 0) cola.splice(i, 1);
          if (va && va.nuevo) delete creando[plegar(va.nuevo)];
          x._decidido = false; App.vaciar(el).appendChild(abierta); el.classList.remove('hecha');
        } }, 'Deshacer');
        var linea = h('div.recordar-linea', App.icono(accion === 'descartar' ? 'papelera' : 'ok'), h('span', dicho), deshacer);
        App.vaciar(el).appendChild(linea); el.classList.add('hecha');
        item.mandar = function () {
          deshacer.remove();
          return mandar(accion, d).then(function (ok) {
            if (ok === false) { x._decidido = false; App.vaciar(el).appendChild(abierta); el.classList.remove('hecha'); }
          });
        };
        item.timer = setTimeout(function () { var i = cola.indexOf(item); if (i >= 0) { cola.splice(i, 1); item.mandar(); } }, DEMORA);
        cola.push(item);
      }
      return el;
    }
    /* Adónde lleva a un proyecto una decisión ({nuevo} o {proyecto, titulo}), o null si va a la memoria o se descarta. */
    function aDonde(x, accion, d) {
      if (accion === 'proyecto' && d) return d.nuevo ? { nuevo: d.nuevo } : { proyecto: d.proyecto, titulo: nombreProyecto(d.proyecto) };
      if (accion === 'sumar' && x.proyecto) return { proyecto: x.proyecto, titulo: x.proyectoTitulo || x.proyecto };
      if (accion === 'sumar' && x.proyectoNuevo) return { nuevo: x.proyectoNuevo };
      return null;
    }
    /* Una tarjeta fue a un proyecto: las otras de la hoja que sugerían el mismo «proyecto nuevo» (o que no tenían destino de
       proyecto y venían de la misma charla con sugerencia nueva) pasan a ese, y el proyecto que se está creando se ofrece en «A un
       proyecto…» aunque todavía no exista (se crea cuando termina el «Deshacer»). */
    function llevarIguales(x, va) {
      if (va.nuevo) creando[plegar(va.nuevo)] = va.nuevo;
      var era = x.proyectoNuevo ? plegar(x.proyectoNuevo) : '';
      if (!era) return;
      fichas.forEach(function (f) {
        var o = f.x;
        if (o === x || o._decidido || o.proyecto || !o.proyectoNuevo || plegar(o.proyectoNuevo) !== era) return;
        if (va.nuevo) { o.proyectoNuevo = va.nuevo; o._destino = { nuevo: va.nuevo }; }
        else { o.proyectoNuevo = ''; o.proyecto = va.proyecto; o.proyectoTitulo = va.titulo; o._destino = { proyecto: va.proyecto }; }
        f.repintar();
      });
    }
    function plegar(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
    var fichas = [], creando = {};
    /* el título de un proyecto elegido en la hoja (para decir adónde fue) */
    var titulos = {};
    function nombreProyecto(slug) { return titulos[slug] || slug; }

    cargar();
    return hj;
  }

  App.ParaLaMemoria = { abrir: abrir };
})();
