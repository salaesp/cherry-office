// «Esto parece una estafa» (cuidado.ts, issue #77): reglas fijas que miran un texto y dicen si se parece a las estafas de
// siempre: alguien de la familia con un número nuevo que pide plata, un código que te piden pasar, el banco o un organismo
// que dice que tu cuenta está bloqueada, un premio que hay que cobrar, o plata con apuro.
// No guarda ni devuelve el texto: solo el motivo. Lo usa la captura de WhatsApp (whatsapp-captura.ts), que corre aparte y
// no le manda a la oficina el texto de los chats que no se eligieron, y la vista simple con lo que la persona le cuenta a
// la secretaría. No importa nada: tiene que poder cargarse en el proceso de la captura.

export type MotivoEstafa = 'familia' | 'codigo' | 'banco' | 'premio' | 'apuro'

/** Sin mayúsculas ni tildes, para comparar. */
const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ')

const nuevoNumero = /\b(cambie|cambio|cambiaste|nuevo|otro) (de )?(numero|celu|celular|telefono|whats?app)\b|\beste es mi (nuevo )?(numero|celu)\b|\bagenda(me|lo) (este|el nuevo)\b|\b(perdi|rompi) (el|mi) (celu|celular|telefono)\b|\bse me (rompio|cayo|mojo) (el )?(celu|celular|telefono)\b|\bme robaron (el )?(celu|celular|telefono)\b/
const familia = /\b(abu|abue|abuela|abuelo|mama|mami|ma|papa|pa|tia|tio|hijo|hija|nieto|nieta|sobrino|sobrina|soy yo|adivina quien soy)\b/
const plata = /\b(plata|dinero|pesos|dolares|usd|transferi|transferime|transferirme|transferencia|transferir|cbu|cvu|alias|deposita|depositame|depositar|deposito|mercado ?pago|presta|prestas|prestame|pagar|pagame|pago|giro|cuenta (bancaria|del banco))\b/
const codigo = /\b(codigo|clave|pin|token|contrasena|6 digitos|seis digitos)\b/
const pedirPasar = /\b(pasa|pasas|pasame|pasamelo|pasarme|mandame|mandamelo|decime|decimelo|dame|envia|enviame|reenvia|reenviame|reenviamelo|dictame|te (llego|llega|va a llegar)|me lo (pasas|mandas|reenvias|decis|dictas)|(te|me) (lo )?mand(e|aste) (un |el )?(\w+ )?(por error|sin querer|equivocad[oa]))\b/
const entidad = /\b(banco|anses|afip|arca|pami|home ?banking|tarjeta|cuenta|correo argentino|mercado ?libre|whats?app)\b/
const bloqueo = /\b(bloquead[oa]|suspendid[oa]|vencid[oa]|inhabilitad[oa]|desactivad[oa]|actualiza(r|ndo)?|verifica(r|ndo|cion)?|valida(r|cion)?|reactiva(r|cion)?|confirma(r|cion)?)\b/
const datos = /\b(dni|datos|clave|codigo|numero de (la )?tarjeta|cvv|usuario)\b/
const premio = /\b(ganaste|ganador|ganadora|premio|sorteo|regalo|beneficio|bono|reintegro|subsidio|cobrar)\b/
const enlace = /https?:\/\/|www\.|\bbit\.ly\b|\bwa\.me\b|\.(com|net|ar|xyz|info|site|online)\b/
const apuro = /\b(urgente|urgencia|ya mismo|ahora mismo|rapido|hoy sin falta|apurate|no le digas|no les digas|no le cuentes|no les cuentes|es un secreto|entre nosotros)\b/

/** El motivo, si el texto se parece a una estafa; si no, undefined. `conocido`: quien escribe está en la agenda; entonces
 *  «plata con apuro» sola no alcanza (la familia de verdad también pide un CBU rápido), pero un código o el banco sí. */
export function revisarEstafa(texto: string, o: { conocido?: boolean } = {}): MotivoEstafa | undefined {
  if (typeof texto !== 'string' || texto.trim().length < 8) return undefined
  const t = normal(texto.slice(0, 4000))
  const hay = (r: RegExp) => r.test(t)
  if (hay(nuevoNumero) && (hay(plata) || hay(apuro) || hay(codigo))) return 'familia'
  if (!o.conocido && hay(familia) && hay(plata) && hay(apuro)) return 'familia'
  if (hay(codigo) && hay(pedirPasar)) return 'codigo'
  if (hay(entidad) && hay(bloqueo) && (hay(enlace) || hay(datos) || hay(plata))) return 'banco'
  if (hay(premio) && (hay(enlace) || hay(datos) || hay(plata))) return 'premio'
  if (!o.conocido && hay(plata) && hay(apuro)) return 'apuro'
  return undefined
}

/** Qué pide, en una frase sin sujeto: «pide plata diciendo ser de la familia, con un número nuevo». */
export const queSePide: Record<MotivoEstafa, string> = {
  familia: 'pide plata diciendo ser de la familia, con un número nuevo',
  codigo: 'pide que pase un código',
  banco: 'dice ser del banco o de un organismo y pide datos',
  premio: 'dice que ganó un premio y pide datos o plata para cobrarlo',
  apuro: 'pide plata con apuro',
}

/** Qué hacer, para la persona (vista simple). */
export const queHacer: Record<MotivoEstafa, string> = {
  familia: 'Alguien dice ser de la familia y pide plata. No mandes nada: llamá a esa persona a su número de siempre.',
  codigo: 'Te piden un código. Nunca lo pases: ni el banco ni WhatsApp te lo piden.',
  banco: 'Los bancos no escriben así. No toques el enlace ni mandes datos.',
  premio: 'Nadie regala premios por mensaje. No toques el enlace ni mandes datos.',
  apuro: 'Te apuran para que mandes plata. No mandes nada sin hablarlo antes.',
}
