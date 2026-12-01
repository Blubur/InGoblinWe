/**
 * Motor de dados (documento unificado 16.1): notación, límites y tiradas. Lógica pura; el azar
 * viene de fuera (por defecto crypto.randomInt) para poder probarla. Las tiradas solo se hacen en
 * el servidor: el navegador pide «2d6+3» y recibe el resultado ya guardado.
 *
 * Notación (sin distinguir mayúsculas; los espacios se ignoran):
 *   1d20, d20        un dado de 20 caras
 *   2d6+3, 1d8-1     varios términos sumados o restados (dados y números)
 *   4d6k3, 4d6kh3    tira 4 y se queda con los 3 más altos; 2d20kl1, el más bajo
 *   1d%              lo mismo que 1d100
 *   2d[destino]      dados propios de la comunidad (sus caras pueden ser texto)
 */
import { randomInt } from 'node:crypto';

/** Un dado propio de la comunidad: «destino» con caras «Éxito», «Fallo»… */
export interface CustomDie {
  nombre: string;
  etiqueta: string;
  caras: string[];
}

export interface DiceLimits {
  /** Dados como mucho en una tirada (entre todos sus términos). */
  maxDice: number;
}

export const CUSTOM_DIE_NAME = /^[a-z0-9_]{1,20}$/;
export const MAX_NOTATION = 100;
const MAX_TERMS = 10;
const MAX_SIDES = 1000;
const MAX_CONSTANT = 100_000;

type DiceTerm = {
  kind: 'dice';
  sign: 1 | -1;
  count: number;
  sides: number;
  custom: CustomDie | null;
  keep: { mode: 'alto' | 'bajo'; n: number } | null;
  text: string;
};
type ConstTerm = { kind: 'const'; sign: 1 | -1; value: number; text: string };
export type Term = DiceTerm | ConstTerm;

export type ParseResult = { ok: true; terms: Term[]; notation: string } | { ok: false; error: string };

const TERM = /^(\d*)d(\d+|%|\[([a-z0-9_]{1,20})\])(?:k([hl]?)(\d+))?$/;

/** Lee una notación como «2d6+1d4-1». Devuelve los términos o por qué no vale. */
export function parseNotation(input: string, custom: CustomDie[], limits: DiceLimits): ParseResult {
  const notation = input.replace(/\s+/g, '').toLowerCase();
  if (!notation) return { ok: false, error: 'Escribe una tirada, como 1d20 o 2d6+3' };
  if (notation.length > MAX_NOTATION) return { ok: false, error: `La tirada es demasiado larga (como mucho ${MAX_NOTATION} caracteres)` };
  // Separar en términos con su signo: «2d6+3-1d4» → +2d6, +3, -1d4.
  const parts = notation.match(/[+-]?[^+-]+/g);
  if (!parts || parts.join('') !== notation) return { ok: false, error: `No entiendo «${input.trim()}»` };
  if (parts.length > MAX_TERMS) return { ok: false, error: `Como mucho ${MAX_TERMS} términos por tirada` };
  const terms: Term[] = [];
  let dice = 0;
  for (const part of parts) {
    const sign: 1 | -1 = part.startsWith('-') ? -1 : 1;
    const text = part.replace(/^[+-]/, '');
    if (/^\d+$/.test(text)) {
      const value = Number(text);
      if (value > MAX_CONSTANT) return { ok: false, error: `${text} es demasiado grande` };
      terms.push({ kind: 'const', sign, value, text });
      continue;
    }
    const match = TERM.exec(text);
    if (!match) return { ok: false, error: `No entiendo «${text}» (ejemplos: 1d20, 2d6+3, 4d6k3, 1d[nombre])` };
    const count = match[1] ? Number(match[1]) : 1;
    if (count < 1) return { ok: false, error: `«${text}»: tira al menos un dado` };
    let sides: number;
    let die: CustomDie | null = null;
    if (match[3]) {
      die = custom.find((item) => item.nombre === match[3]) ?? null;
      if (!die) return { ok: false, error: `No hay ningún dado «${match[3]}» en esta comunidad` };
      sides = die.caras.length;
    } else {
      sides = match[2] === '%' ? 100 : Number(match[2]);
      if (sides < 2 || sides > MAX_SIDES) return { ok: false, error: `«${text}»: los dados van de 2 a ${MAX_SIDES} caras` };
    }
    let keep: DiceTerm['keep'] = null;
    if (match[5] !== undefined) {
      const n = Number(match[5]);
      if (n < 1 || n > count) return { ok: false, error: `«${text}»: no te puedes quedar con ${n} de ${count} dados` };
      keep = { mode: match[4] === 'l' ? 'bajo' : 'alto', n };
    }
    dice += count;
    if (dice > limits.maxDice) return { ok: false, error: `Como mucho ${limits.maxDice} dados por tirada` };
    terms.push({ kind: 'dice', sign, count, sides, custom: die, keep, text });
  }
  if (!terms.some((term) => term.kind === 'dice')) return { ok: false, error: 'La tirada no tiene ningún dado' };
  return { ok: true, terms, notation: terms.map((term, i) => `${term.sign < 0 ? '-' : i > 0 ? '+' : ''}${term.text}`).join('') };
}

/** Un dado tirado: su valor numérico (si lo tiene), la cara que salió y si se descartó. */
export interface RolledDie {
  valor: number | null;
  cara: string;
  descartado: boolean;
}

export interface RolledTerm {
  expresion: string;
  signo: 1 | -1;
  /** d6, d100… o el nombre del dado propio; «numero» para las constantes. */
  tipo: string;
  valores: RolledDie[];
  /** Suma de los dados que cuentan (con su signo); null si alguna cara no es un número. */
  subtotal: number | null;
}

export interface RollResult {
  terminos: RolledTerm[];
  /** null si algún término no es numérico (dados con caras de texto). */
  total: number | null;
}

/** Azar: un entero entre 1 y max (ambos incluidos). */
export type Random = (max: number) => number;

export const secureRandom: Random = (max) => randomInt(1, max + 1);

const NUMBER_FACE = /^[+-]?\d{1,6}$/;

/** Tira los términos ya validados. */
export function rollTerms(terms: Term[], random: Random = secureRandom): RollResult {
  const terminos: RolledTerm[] = terms.map((term) => {
    if (term.kind === 'const') {
      return {
        expresion: term.text,
        signo: term.sign,
        tipo: 'numero',
        valores: [{ valor: term.value, cara: String(term.value), descartado: false }],
        subtotal: term.sign * term.value,
      };
    }
    const valores: RolledDie[] = Array.from({ length: term.count }, () => {
      const face = random(term.sides);
      if (term.custom) {
        const cara = term.custom.caras[face - 1]!;
        return { valor: NUMBER_FACE.test(cara.trim()) ? Number(cara.trim()) : null, cara, descartado: false };
      }
      return { valor: face, cara: String(face), descartado: false };
    });
    if (term.keep) {
      // Ordena por valor (los de texto cuentan como el número de su cara) y descarta los que sobran.
      const order = valores
        .map((die, index) => ({ index, value: die.valor ?? 0 }))
        .sort((a, b) => (term.keep!.mode === 'alto' ? b.value - a.value : a.value - b.value) || a.index - b.index);
      for (const { index } of order.slice(term.keep.n)) valores[index]!.descartado = true;
    }
    const counted = valores.filter((die) => !die.descartado);
    const subtotal = counted.some((die) => die.valor === null) ? null : term.sign * counted.reduce((sum, die) => sum + (die.valor ?? 0), 0);
    return {
      expresion: term.text,
      signo: term.sign,
      tipo: term.custom ? term.custom.nombre : `d${term.sides}`,
      valores,
      subtotal,
    };
  });
  const total = terminos.some((term) => term.subtotal === null) ? null : terminos.reduce((sum, term) => sum + (term.subtotal ?? 0), 0);
  return { terminos, total };
}

/** Texto legible: «[4, (2)] + 3 = 7» (entre paréntesis, los descartados). */
export function describeRoll(result: RollResult): string {
  const parts = result.terminos.map((term, index) => {
    const body = term.tipo === 'numero' ? term.valores[0]!.cara : `[${term.valores.map((die) => (die.descartado ? `(${die.cara})` : die.cara)).join(', ')}]`;
    if (index === 0) return term.signo < 0 ? `− ${body}` : body;
    return `${term.signo < 0 ? '−' : '+'} ${body}`;
  });
  return `${parts.join(' ')}${result.total !== null ? ` = ${result.total}` : ''}`;
}
