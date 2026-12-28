import type { ShopItemInput, WheelTier } from '@goblins/database';

/** Los 24 objetos de ejemplo, en el orden de la rueda (repartidos para que no se junten los de una clase). */
const EXAMPLE: [tier: WheelTier, name: string, description: string][] = [
  ['muy_buena', 'Carta blanca', 'Convierte un fallo tuyo en un éxito.'],
  ['buena', 'Trébol prensado', 'Suma 1 a una tirada.'],
  ['regular', 'Cinta adhesiva', 'Sujeta algo roto hasta la escena siguiente.'],
  ['buena', 'Termo de café', 'Repite una tirada fallida.'],
  ['mala', 'Zapatos chirriantes', 'Resta 1 a tu próxima tirada para no hacer ruido.'],
  ['buena', 'Navaja multiusos', 'Suma 1 a una tirada con cerraduras, cables o mecanismos.'],
  ['regular', 'Pila medio gastada', 'Enciende un aparato durante un minuto.'],
  ['buena', 'Carta de recomendación', 'Suma 1 a una tirada para convencer a alguien.'],
  ['regular', 'Llave sin cerradura', 'No abre nada que conozcas. De momento.'],
  ['buena', 'Linterna', 'Durante una escena, buscas a oscuras sin problema.'],
  ['muy_mala', 'Espejo rajado', 'El master anula uno de tus éxitos. Él elige cuándo.'],
  ['buena', 'Guantes finos', 'Durante una escena, no dejas huellas.'],
  ['muy_buena', 'Llave maestra', 'Abre una cerradura, la que sea, sin tirar.'],
  ['regular', 'Paraguas roto', 'Tapa a medias. Algo es algo.'],
  ['buena', 'Silbato', 'Un compañero te oye, esté donde esté. Utiliza tu imaginación para comunicarte con él.'],
  ['regular', 'Bocadillo de ayer', 'Alimenta. No preguntes más.'],
  ['buena', 'Plano doblado', 'El master te señala una salida o un escondite.'],
  ['mala', 'Reloj atrasado', 'En la próxima escena, actúas en último lugar.'],
  ['regular', 'Ficha de casino', 'Aquí no vale nada. En otro sitio, quién sabe.'],
  ['buena', 'Caja de tiritas', 'Cura una herida leve.'],
  ['regular', 'Postal sin firma', 'Alguien te echa de menos y no dice quién es.'],
  ['buena', 'Periódico de mañana', 'Pregunta por algo que vaya a pasar. El master contesta sí o no.'],
  ['muy_mala', 'Factura a tu nombre', 'Alguien viene a cobrar y sabe dónde estás.'],
  ['regular', 'Calcetín suelto', 'El otro lo tiene alguien.'],
];

/** No se venden ni se gastan solos (los retira quien dirige); los malos, además, no se pueden dar a otros. */
export const WHEEL_EXAMPLE: { item: ShopItemInput; tier: WheelTier }[] = EXAMPLE.map(([tier, name, description], index) => ({
  tier,
  item: {
    name,
    description,
    imageUrl: '',
    price: 0,
    stock: null,
    perUserLimit: null,
    stackable: true,
    forSale: false,
    transferable: tier !== 'mala' && tier !== 'muy_mala',
    consumable: false,
    position: 100 + index,
  },
}));
