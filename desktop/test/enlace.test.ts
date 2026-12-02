// Lo que se decide sin Electron al conectar la app a una oficina remota (src/enlace.ts). Correr: npm test
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { compatibilidad, direccion, leerEnlace, mensajeRed } from '../src/enlace.js'
import { VERSION_API } from '../../backend/src/version.js'

describe('enlace', () => {
  test('el enlace de la oficina trae la dirección y el código', () => {
    assert.deepEqual(leerEnlace('  https://alfred.red.ts.net/#vincular=abcDEF_123-xyz  '), { url: 'https://alfred.red.ts.net', codigo: 'abcDEF_123-xyz' })
    // el del celular también sirve
    assert.deepEqual(leerEnlace('https://alfred.red.ts.net/?movil=1#vincular=abcDEF_123-xyz'), { url: 'https://alfred.red.ts.net', codigo: 'abcDEF_123-xyz' })
  })

  test('la dirección sola con el código aparte; sin esquema se supone https', () => {
    assert.deepEqual(leerEnlace('alfred.red.ts.net', ' abcDEF_123-xyz '), { url: 'https://alfred.red.ts.net', codigo: 'abcDEF_123-xyz' })
    assert.deepEqual(leerEnlace('https://alfred.red.ts.net/algo/', 'abcDEF_123-xyz'), { url: 'https://alfred.red.ts.net', codigo: 'abcDEF_123-xyz' })
  })

  test('errores: sin código, código raro, http fuera de esta compu, credenciales en la URL', () => {
    assert.match((leerEnlace('https://alfred.red.ts.net') as { error: string }).error, /Falta el código/)
    assert.match((leerEnlace('https://a.ts.net/#vincular=<script>') as { error: string }).error, /no se entiende/)
    assert.match((leerEnlace('http://alfred.red.ts.net', 'abcDEF_123-xyz') as { error: string }).error, /https/)
    assert.match((leerEnlace('https://yo:clave@a.ts.net', 'abcDEF_123-xyz') as { error: string }).error, /no se entiende/)
    assert.match((leerEnlace('', 'abcDEF_123-xyz') as { error: string }).error, /Falta la dirección/)
  })

  test('http solo en esta compu (para probar)', () => {
    assert.equal(direccion('http://localhost:8765/'), 'http://localhost:8765')
    assert.equal(direccion('http://127.0.0.1:8765'), 'http://127.0.0.1:8765')
    assert.equal(typeof direccion('ftp://a.ts.net'), 'object')
  })
})

describe('compatibilidad', () => {
  test('el número de API decide', () => {
    assert.equal(compatibilidad({ app: 'prospera-hq', api: VERSION_API }), 'ok')
    assert.equal(compatibilidad({ app: 'prospera-hq' }), 'oficina-vieja') // anterior a que existiera el número
    assert.equal(compatibilidad({ app: 'prospera-hq', api: VERSION_API + 1 }), 'app-vieja')
    assert.equal(compatibilidad({ app: 'prospera-hq', api: 1 }, 2), 'oficina-vieja')
    assert.equal(compatibilidad({ app: 'otra-cosa', api: VERSION_API }), 'no-es-oficina')
  })
})

describe('errores de red', () => {
  test('se traducen', () => {
    assert.match(mensajeRed(new Error('net::ERR_NAME_NOT_RESOLVED')), /Tailscale/)
    assert.match(mensajeRed(new Error('net::ERR_CONNECTION_REFUSED')), /no responde/)
    assert.match(mensajeRed(new Error('net::ERR_CERT_AUTHORITY_INVALID')), /certificado/)
    assert.match(mensajeRed(new Error('net::ERR_TIMED_OUT')), /tardó/)
    assert.equal(mensajeRed('otra cosa'), 'No llego a la oficina.')
  })
})
