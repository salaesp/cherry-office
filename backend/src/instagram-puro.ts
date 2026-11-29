// Lo que no toca la red ni el disco de Instagram (instagram.ts): pasar lo que devuelve Apify (`apify/instagram-scraper`)
// a un formato chico y estable, las métricas que se pueden calcular desde afuera de la cuenta y las notas para comparar
// publicaciones sin mezclar cosas que no se comparan. Viene del spike de tools/instagram-spike (mapeo.mjs).
import { esObjeto, type Obj } from './json.js'

export type TipoPublicacion = 'reel' | 'video' | 'carrusel' | 'foto'

export type Publicacion = {
  codigo: string
  url: string
  tipo: TipoPublicacion
  /** ISO */
  fecha: string | null
  texto: string
  hashtags: string[]
  likes: number | null
  comentarios: number | null
  reproducciones: number | null
  /** segundos */
  duracion: number | null
  fijada: boolean
  /** Cuentas coautoras (publicación en colaboración). */
  colaboradores: string[]
  /** «Canción — Artista» o «Original audio — cuenta». */
  audio: string | null
  colaboracionPaga: boolean
  ultimosComentarios: string[]
  /** Link al video (vence en horas o pocos días). */
  video: string | null
}

export type Perfil = {
  cuenta: string
  nombre: string
  bio: string
  enlace: string | null
  categoria: string | null
  verificada: boolean
  privada: boolean
  seguidores: number | null
  publicacionesTotal: number | null
  publicaciones: Publicacion[]
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null)
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const lista = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

export const InstagramPuro = {
  /** Nombre de cuenta limpio: sin @, sin URL, en minúsculas. undefined si no parece un usuario de Instagram. */
  cuenta(texto: unknown): string | undefined {
    let s = typeof texto === 'string' ? texto.trim() : ''
    const url = s.match(/instagram\.com\/([^/?#]+)/i)
    if (url) s = url[1]!
    s = s.replace(/^@/, '').toLowerCase()
    return /^[a-z0-9._]{1,30}$/.test(s) && !/^\.|\.$|\.\./.test(s) ? s : undefined
  },

  tipo(p: Obj): TipoPublicacion {
    if (p.productType === 'clips') return 'reel'
    if (p.type === 'Sidecar') return 'carrusel'
    if (p.type === 'Video') return 'video'
    return 'foto'
  },

  publicacion(p: Obj): Publicacion | undefined {
    const codigo = txt(p.shortCode)
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(codigo)) return undefined
    const musica = esObjeto(p.musicInfo) ? [txt(p.musicInfo.song_name), txt(p.musicInfo.artist_name)].filter(Boolean).join(' — ') : ''
    return {
      codigo,
      url: `https://www.instagram.com/p/${codigo}/`,
      tipo: InstagramPuro.tipo(p),
      fecha: typeof p.timestamp === 'string' && !Number.isNaN(Date.parse(p.timestamp)) ? new Date(p.timestamp).toISOString() : null,
      texto: txt(p.caption),
      hashtags: [...new Set(lista(p.hashtags).filter((x): x is string => typeof x === 'string').map((x) => '#' + x.replace(/^#/, '').toLowerCase()))],
      likes: num(p.likesCount),
      comentarios: num(p.commentsCount),
      reproducciones: num(p.videoPlayCount) ?? num(p.igPlayCount) ?? num(p.videoViewCount),
      duracion: num(p.videoDuration),
      fijada: p.isPinned === true,
      colaboradores: [...new Set(lista(p.coauthorProducers).map((c) => (esObjeto(c) ? txt(c.username).toLowerCase() : '')).filter(Boolean))],
      audio: musica || null,
      colaboracionPaga: p.paidPartnership === true,
      ultimosComentarios: lista(p.latestComments).slice(0, 5).map((c) => (esObjeto(c) ? txt(c.text) : '')).filter(Boolean),
      video: typeof p.videoUrl === 'string' && /^https:\/\//.test(p.videoUrl) ? p.videoUrl : null,
    }
  },

  /** Como en el perfil: primero las fijadas y después de la más nueva a la más vieja (Apify las devuelve mezcladas). */
  ordenar(ps: Publicacion[]): Publicacion[] {
    return [...ps].sort((a, b) => Number(b.fijada) - Number(a.fijada) || (b.fecha ?? '').localeCompare(a.fecha ?? ''))
  },

  /** Los datos del perfil (`resultsType: "details"`) y, si vinieron, las publicaciones de otra corrida (`"posts"`), que
   *  reemplazan a las `latestPosts` del perfil (esas no traen el tipo de reel ni las reproducciones). */
  perfil(d: unknown, posts: unknown[] = []): Perfil | undefined {
    if (!esObjeto(d) || d.error !== undefined || typeof d.username !== 'string') return undefined
    const fuente = posts.length > 0 ? posts : lista(d.latestPosts)
    const pubs = fuente.filter(esObjeto).filter((p) => p.error === undefined).map((p) => InstagramPuro.publicacion(p)).filter((p): p is Publicacion => p !== undefined)
    const unicas = [...new Map(pubs.map((p) => [p.codigo, p])).values()]
    return {
      cuenta: d.username.toLowerCase(),
      nombre: txt(d.fullName),
      bio: txt(d.biography),
      enlace: typeof d.externalUrl === 'string' ? d.externalUrl : null,
      categoria: typeof d.businessCategoryName === 'string' ? d.businessCategoryName : null,
      verificada: d.verified === true,
      privada: d.private === true,
      seguidores: num(d.followersCount),
      publicacionesTotal: num(d.postsCount),
      publicaciones: InstagramPuro.ordenar(unicas),
    }
  },

  /** Días entre la publicación y `ahora` (cuánto tiempo tuvo para sumar). */
  dias(fecha: string | null, ahora: number): number | null {
    if (!fecha) return null
    return Math.max(0, Math.floor((ahora - Date.parse(fecha)) / 86_400_000))
  },

  /**
   * Lo que se puede medir desde afuera. `alcanceAproxPct` = reproducciones ÷ seguidores (no es el alcance real, que solo ve
   * la dueña: una persona puede verlo varias veces). `interaccionVistasPct` = (likes + comentarios) ÷ reproducciones.
   * `interaccionSeguidoresPct` = (likes + comentarios) ÷ seguidores.
   */
  metricas(p: Publicacion, seguidores: number | null): { alcanceAproxPct: number | null; interaccionVistasPct: number | null; interaccionSeguidoresPct: number | null } {
    const inter = (p.likes ?? 0) + (p.comentarios ?? 0)
    const v = p.reproducciones
    const pct = (x: number) => (x >= 1 ? Math.round(x * 100) / 100 : Number(x.toPrecision(2)))
    return {
      alcanceAproxPct: v !== null && seguidores ? Math.round((1000 * v) / seguidores) / 10 : null,
      interaccionVistasPct: v ? Math.round((1000 * inter) / v) / 10 : null,
      interaccionSeguidoresPct: seguidores ? pct((100 * inter) / seguidores) : null,
    }
  },

  /** Por qué una publicación no se compara de igual a igual con las demás. */
  notas(p: Publicacion, cuenta: string, ahora: number): string[] {
    const n: string[] = []
    const d = InstagramPuro.dias(p.fecha, ahora)
    if (p.colaboradores.length > 0) n.push(`colaboración con ${p.colaboradores.map((c) => '@' + c).join(', ')}: la ven los seguidores de todas las cuentas`)
    else if (p.audio && /^original audio/i.test(p.audio) && !p.audio.toLowerCase().includes(cuenta)) n.push('el audio es de otra cuenta: puede haber sido una colaboración')
    if (p.fijada) n.push('fijada: sigue sumando con las visitas al perfil')
    if (d !== null && d < 7) n.push(`tiene ${d === 0 ? 'menos de un día' : d === 1 ? '1 día' : `${d} días`}: todavía suma reproducciones`)
    if (p.colaboracionPaga) n.push('colaboración paga')
    return n
  },

  /** Promedios por tipo, para tener una referencia de la cuenta. */
  resumenPorTipo(perfil: Perfil): Obj {
    const out: Obj = {}
    const prom = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null)
    for (const t of ['reel', 'video', 'carrusel', 'foto'] as const) {
      const ps = perfil.publicaciones.filter((p) => p.tipo === t)
      if (ps.length === 0) continue
      const ok = (f: (p: Publicacion) => number | null) => ps.map(f).filter((x): x is number => x !== null)
      out[t] = {
        cantidad: ps.length,
        likes: prom(ok((p) => p.likes)),
        comentarios: prom(ok((p) => p.comentarios)),
        reproducciones: prom(ok((p) => p.reproducciones)),
      }
    }
    return out
  },

  /**
   * true si una transcripción de Whisper se trabó en un bucle («el que es el que es…»), algo que le pasa con música o casi
   * sin voz: una frase de tres palabras que domina el texto.
   */
  trabada(texto: string): boolean {
    const t = texto.trim()
    if (t.length < 40) return false
    const palabras = t.toLowerCase().split(/\s+/)
    const cuenta = new Map<string, number>()
    for (let i = 0; i + 3 <= palabras.length; i++) {
      const g = palabras.slice(i, i + 3).join(' ')
      cuenta.set(g, (cuenta.get(g) ?? 0) + 1)
    }
    const max = Math.max(0, ...cuenta.values())
    return max >= 6 && max * 3 > palabras.length * 0.3
  },

  /** Una persona hablando dice 2 o 3 palabras por segundo: con menos de 0,5 casi no hay voz (suele ser música, y Whisper
   *  «oye» palabras sueltas en la canción). */
  pocaVoz(texto: string, segundos: number): boolean {
    const n = texto.trim() === '' ? 0 : texto.trim().split(/\s+/).length
    return n > 0 && n / Math.max(segundos, 1) < 0.5
  },
}
