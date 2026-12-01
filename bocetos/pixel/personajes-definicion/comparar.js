/* Genera comparacion.png: la referencia a la izquierda y, a la derecha, la versión actual de figura2.js
   (una grande y seis variantes, mismo armado que la referencia). Uso: node comparar.js [salida.png] */
const { chromium } = require('playwright'), path = require('path');
(async () => {
  const dir = __dirname, out = process.argv[2] || path.join(dir, 'comparacion.png');
  const html = `<html><body style="margin:0;background:#c8c8c8;display:flex;gap:20px;padding:20px">
  <img src="file://${dir}/referencia.png" style="image-rendering:pixelated;width:540px;height:540px">
  <canvas id=c width=540 height=540 style="background:#c8c8c8"></canvas>
  <script src="file://${dir}/figura2.js"></script><script src="file://${dir}/equipo2.js"></script>
  <script>
  const g=c.getContext('2d'), j=(a,d)=>Object.assign(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(d)));
  Figura2.dibujar(g, BASE2, -40, 20, 6);
  VARIANTES2.forEach((v,i)=>Figura2.dibujar(g, j(BASE2,v.d), 205+(i%3)*90, 20+Math.floor(i/3)*250, 3));
  </script></body></html>`;
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1120, height: 580 } });
  p.on('pageerror', e => console.log('ERROR', e.message));
  const tmp = path.join(require('os').tmpdir(), 'comparar-' + process.pid + '.html'); require('fs').writeFileSync(tmp, html); await p.goto('file://' + tmp); await p.waitForTimeout(300); await p.screenshot({ path: out }); await b.close();
  console.log(out);
})();
