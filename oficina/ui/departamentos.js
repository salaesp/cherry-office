/* Departamentos: cada uno es una sala del edificio. Crear, renombrar, cambiar color y borrar (moviendo a su gente).
   Se abre desde nav.js (modo «departamentos», ruta #/equipo/departamentos), la paleta de comandos y el menú de la app.
   Llama a /api/departamentos (POST, PATCH, DELETE): rutas en backend/src/rutas-departamentos.ts, reglas en
   backend/src/departamentos.ts, contrato en backend/API.md#departamentos. */
(function () {
  'use strict';
  var h = App.h, api = App.api;

  App.Departamentos = {
    /* `crear` (opcional) reemplaza a App.hoja: la ventana de Ajustes lo usa para dibujar la sección adentro */
    abrir: function (crear) {
      var hj = (crear || App.hoja)({ titulo: 'Departamentos', ancho: 520 });
      /* una caja con una fila por departamento (App.fila): el color, el nombre y la misión se editan ahí mismo; a la
         derecha cuántos agentes tiene y «⋯» (color, borrar). Debajo, la nota de que se guarda solo */
      var lista = h('div');
      var nuevo = h('div.dep-nuevo');
      App.add(hj.cuerpo, h('div.cuerpo-panel', h('div', lista, h('div.ayuda', 'Cada departamento es una sala del edificio. El edificio crece solo cuando sumás más. Los cambios se guardan solos.')), nuevo));
      var botonNuevo = h('button.btn' + (hj.enVentana ? '.primario' : ''), { onclick: function () { filaNueva(); } }, App.icono('mas'), 'Nuevo departamento');
      App.add(hj.pie, hj.enVentana ? App.acciones(null, botonNuevo) : App.acciones([botonNuevo], App.boton.listo(hj)));

      /* «Nuevo departamento» como una fila al final de la lista, sin ventana */
      function filaNueva() {
        var o = App.E.oficina;
        var inp = h('input.campo', { maxlength: 60, placeholder: 'Nombre del departamento', 'aria-label': 'Nombre del departamento nuevo' });
        function crear() {
          var v = inp.value.trim(); if (!v) { inp.focus(); return; }
          ok.disabled = true;
          api.post('/api/departamentos', { nombre: v, color: App.PALETA[o.departamentos.length % App.PALETA.length] })
            .then(function (r) { App.actualizar(r.oficina); App.vaciar(nuevo); botonNuevo.disabled = false; pintar(); App.guardado('Departamento «' + v + '» creado.'); })
            .catch(function (e) { App.fallo(e); ok.disabled = false; });
        }
        function cancelar() { App.vaciar(nuevo); botonNuevo.disabled = false; }
        var ok = h('button.btn.primario', { onclick: crear }, 'Crear');
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); crear(); } if (e.key === 'Escape') { e.stopPropagation(); cancelar(); } });
        App.add(App.vaciar(nuevo), inp, h('button.btn', { onclick: cancelar }, 'Cancelar'), ok);
        botonNuevo.disabled = true; inp.focus();
      }

      function pintar() {
        var o = App.E.oficina;
        App.vaciar(lista);
        if (!o.departamentos.length) {
          /* en una oficina recién creada, lo natural es pedirle a la secretaría que arme el equipo (docs/plan-secretaria-creadora.md) */
          var pista = App.pistaSecretaria ? App.pistaSecretaria('Contale cómo trabajás y te propone departamentos y equipo.') : null;
          if (pista) lista.appendChild(pista);
          lista.appendChild(App.vacio('capas', 'Todavía no hay departamentos', 'Creá el primero con «Nuevo departamento».'));
          return;
        }
        var filas = o.departamentos.map(function (d) {
          var n = o.agentes.filter(function (a) { return a.departamento === d.id; }).length;
          var cambiarColor = function (ancla) { App.elegirColor(ancla, d.color, function (c) { guardar(d.id, { color: c }, pintar, { color: d.color }); }); };
          var muestra = h('button.muestra', { style: { background: d.color }, title: 'Cambiar color', onclick: function () { cambiarColor(muestra); } });
          var inp = h('input.dep-nombre', { value: d.nombre, maxlength: 60, 'aria-label': 'Nombre del departamento', title: 'Clic para cambiar el nombre' });
          var guardarNombre = function () { var v = inp.value.trim(); if (v && v !== d.nombre) guardar(d.id, { nombre: v }, pintar, { nombre: d.nombre }); else inp.value = d.nombre; };
          inp.addEventListener('blur', guardarNombre);
          inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); });
          /* misión: una línea que dice para qué existe el departamento; se guarda al salir del campo.
             Si el backend la ignora, el campo simplemente queda vacío al reabrir. */
          var ultima = d.mision || '';
          var mis = h('textarea.dep-mision', { rows: 1, maxlength: 600, placeholder: 'Agregá una misión: para qué existe este departamento', 'aria-label': 'Misión de ' + d.nombre });
          mis.value = ultima;
          /* crece con el texto: se lee como un párrafo, no como una caja */
          var ajustar = function () { mis.style.height = 'auto'; mis.style.height = mis.scrollHeight + 'px'; };
          mis.addEventListener('input', ajustar);
          requestAnimationFrame(ajustar);
          mis.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); mis.blur(); } if (e.key === 'Escape') { mis.value = ultima; ajustar(); mis.blur(); } });
          inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { inp.value = d.nombre; inp.blur(); } });
          mis.addEventListener('blur', function () {
            var v = mis.value.trim();
            if (v === ultima) return;
            api.patch('/api/departamentos/' + encodeURIComponent(d.id), { mision: v }).then(function (r) {
              var antes = ultima;
              ultima = v; if (r && r.oficina) App.actualizar(r.oficina);
              App.guardado('Misión guardada.', function () { guardar(d.id, { mision: antes }, pintar); });
            }).catch(function (e) { App.fallo(e); });
          });
          return App.fila({ clase: 'dep-fila', marca: muestra, titulo: inp, sub: mis,
            estado: h('span.insignia', n + (n === 1 ? ' agente' : ' agentes')),
            mas: [{ texto: 'Cambiar color', icono: 'chispa', accion: function () { cambiarColor(muestra); } },
              { texto: 'Decoración de la sala', icono: 'edificio', nota: d.ambienteManual ? AMBIENTES[d.ambiente] : 'Automática', accion: function () { elegirAmbiente(muestra, d, pintar); } }, '-',
              { texto: 'Borrar departamento', icono: 'papelera', peligro: true, accion: function () { borrar(d, n, pintar, hj); } }] });
        });
        lista.appendChild(App.caja(filas));
      }
      pintar();
    },
    agregar: function (alListo) { agregar(alListo); },
    guardar: function (id, cambios, alListo) { guardar(id, cambios, alListo); },
    borrar: function (d, alListo) {
      var n = App.E.oficina.agentes.filter(function (a) { return a.departamento === d.id; }).length;
      borrar(d, n, alListo);
    }
  };
  /* `antes` (opcional): los valores de antes; con eso el aviso «Guardado» ofrece «Deshacer» */
  /* decoración de la sala (ambiente): la elige sola la oficina según el nombre y la misión (backend/src/ambientes.ts),
     o la persona a mano; «Automática» vuelve a dejarla elegir */
  var AMBIENTES = { comercial: 'Comercial', tecnologia: 'Tecnología', creativo: 'Creativo', finanzas: 'Finanzas', legal: 'Legal',
    atencion: 'Atención', operaciones: 'Operaciones', personas: 'Personas', datos: 'Datos', general: 'General' };
  function elegirAmbiente(ancla, d, alListo) {
    var antes = d.ambienteManual ? d.ambiente : null;
    var items = [{ titulo: 'Decoración de la sala' },
      { texto: 'Automática', nota: d.ambienteManual ? '' : '✓', accion: function () { if (d.ambienteManual) guardar(d.id, { ambiente: null }, alListo, { ambiente: antes }); } }, '-'];
    Object.keys(AMBIENTES).forEach(function (k) {
      items.push({ texto: AMBIENTES[k], nota: d.ambienteManual && d.ambiente === k ? '✓' : '', accion: function () { if (antes !== k) guardar(d.id, { ambiente: k }, alListo, { ambiente: antes }); } });
    });
    App.menu(ancla, items);
  }

  function guardar(id, cambios, alListo, antes) {
    api.patch('/api/departamentos/' + encodeURIComponent(id), cambios).then(function (r) {
      App.actualizar(r.oficina); if (alListo) alListo();
      App.guardado('Guardado.', antes ? function () { guardar(id, antes, alListo); } : null);
    }).catch(function (e) { App.fallo(e); if (alListo) alListo(); });
  }
  /* desde fuera de la lista (⌘K, menú «Nuevo»): se pregunta el nombre */
  function agregar(alListo) {
    var o = App.E.oficina;
    App.preguntar('Nuevo departamento', 'Nombre').then(function (nombre) {
      if (!nombre) return;
      api.post('/api/departamentos', { nombre: nombre, color: App.PALETA[o.departamentos.length % App.PALETA.length] })
        .then(function (r) { App.actualizar(r.oficina); if (alListo) alListo(); App.guardado('Departamento «' + nombre + '» creado.'); }).catch(App.fallo);
    });
  }
  /* `padre` (opcional): la hoja de Departamentos; en el celular, la pregunta es una pantalla de adentro suya */
  function borrar(d, n, alListo, padre) {
    var o = App.E.oficina;
    if (!n) {
      App.confirmar('¿Borrar ' + d.nombre + '?', 'La sala desaparece del edificio.', 'Borrar', true).then(function (si) {
        if (si) api.del('/api/departamentos/' + encodeURIComponent(d.id)).then(function (r) { App.actualizar(r.oficina); if (alListo) alListo(); }).catch(App.fallo);
      });
      return;
    }
    var otros = o.departamentos.filter(function (x) { return x.id !== d.id; });
    if (!otros.length) { App.aviso('Es el único departamento y tiene gente. Creá otro primero para moverlos.', true); return; }
    var hj2 = App.empujar(padre, { titulo: '¿Borrar ' + d.nombre + '?', ancho: 420 });
    var destino = App.elegir({ etiqueta: 'Departamento al que pasan', valor: otros[0].id,
      opciones: otros.map(function (x) { return { valor: x.id, titulo: x.nombre, color: x.color }; }) });
    App.add(hj2.cuerpo, App.grupoForm([['¿A qué departamento los paso?', destino, { ancho: true, ayuda: 'Tiene ' + n + (n === 1 ? ' agente' : ' agentes') + '.' }]]));
    App.add(hj2.pie, App.boton.cancelar(hj2), App.boton.principal(h('button.btn.peligro', {
      onclick: function () {
        api.del('/api/departamentos/' + encodeURIComponent(d.id), { moverA: destino.valor() }).then(function (r) { hj2.cerrar(); App.actualizar(r.oficina); if (alListo) alListo(); }).catch(App.fallo);
      }
    }, 'Mover y borrar')));
  }


})();
