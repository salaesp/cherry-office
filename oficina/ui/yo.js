/* YO: quien dirige la oficina (nombre y apariencia: `duenio` y `avatarDuenio` de
   oficina.json, se cambian con /api/perfil): los agentes te llaman por ese nombre. En la oficina tenés tu despacho de Dirección, con tu bandeja de
   entregas sobre el escritorio; en la lista del equipo, tu fila arriba de todos (app.js filaYo). */
window.App = window.App || {};
App.Yo = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  function perfil() { var o = App.E.oficina; return o ? { nombre: o.duenio || '', avatar: o.avatarDuenio || null } : { nombre: '', avatar: null }; }
  function nombre() { return perfil().nombre || ''; }
  /* para los retratos: el mismo formato que un agente */
  function comoAgente() { var p = perfil(); return { id: 'yo', nombre: p.nombre || 'Vos', avatar: p.avatar || { semilla: 'yo' } }; }
  function retrato(clase, tam) { return App.retratoImg(comoAgente(), clase, tam); }

  /* la bajada de tu fila en la lista del equipo (app.js filaYo): lo que tenés para revisar */
  function subtitulo() {
    var E = App.Entregables; if (!E) return 'Todo al día';
    // lo de una charla no cuenta: se ve leyendo la charla (Equipo › sin leer)
    var piden = E.piden(), leer = E.paraLeer(), t = [];
    if (piden) t.push(App.plural(piden, 'entrega te espera', 'entregas te esperan'));
    if (leer) t.push(App.plural(leer, 'para leer', 'para leer'));
    return t.length ? t.join(' · ') : 'Todo al día';
  }
  function refrescar() { var el = document.querySelector('.persona.yo .persona-rol'); if (el) el.textContent = subtitulo(); }

  /* hoja «Quién dirige»: nombre y apariencia. `padre` (opcional): la hoja desde donde se abre (Ajustes › General); en el
     celular es una pantalla de adentro suya. `alGuardar` avisa para que actualice lo que muestra. */
  function abrir(padre, alGuardar) {
    var p = perfil();
    var hj = App.empujar(padre, { titulo: 'Tu perfil', ancho: 680 });
    var n = h('input.campo', { value: p.nombre || '', maxlength: 80, placeholder: 'Tu nombre', autofocus: true });
    var ava = App.EditorAvatar(p.avatar || { semilla: 'yo' }, function () { return 'yo'; });
    var err = h('div.error-txt');
    App.add(hj.cuerpo, h('div.editor', ava.el, h('div.editor-datos',
      App.grupoForm([['Tu nombre', n, { ancho: true, ayuda: 'Los agentes te llaman por este nombre, te piden aprobaciones y te dejan lo que terminan en la bandeja de tu despacho.' }]],
        'Dirigís esta oficina' + (App.E.oficina ? ' («' + App.E.oficina.nombre + '»)' : '') + '; las demás pueden tener otro nombre y otra apariencia.'),
      err)));
    var ok = h('button.btn.primario', {
      onclick: function () {
        if (!n.value.trim()) { err.textContent = 'Poné tu nombre.'; n.focus(); return; }
        ok.disabled = true;
        App.api.put('/api/perfil', { nombre: n.value.trim(), avatar: ava.valor() }).then(function (r) {
          hj.cerrar();
          if (App.E.estado) App.E.estado.perfil = r.perfil;
          App.actualizar(r.oficina);
          App.aviso('Listo, ' + r.perfil.nombre + '.');
          if (alGuardar) alGuardar();
        }).catch(function (e) { err.textContent = e.message; ok.disabled = false; });
      }
    }, 'Guardar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok, { abajo: true }));
  }

  return { perfil: perfil, nombre: nombre, retrato: retrato, comoAgente: comoAgente, refrescar: refrescar, abrir: abrir };
})();
