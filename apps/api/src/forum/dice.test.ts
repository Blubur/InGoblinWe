import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeRoll, parseNotation, rollTerms, type CustomDie, type Random } from './dice';

const destino: CustomDie = { nombre: 'destino', etiqueta: 'Destino', caras: ['Éxito', 'Fallo', 'Crítico'] };
const numeros: CustomDie = { nombre: 'fate', etiqueta: 'Fate', caras: ['-1', '0', '+1'] };
const limits = { maxDice: 20 };

/** Azar previsible: devuelve los valores en orden. */
const sequence = (...values: number[]): Random => {
  let i = 0;
  return () => values[i++ % values.length]!;
};

test('dados: notaciones válidas', () => {
  const parse = (text: string) => {
    const result = parseNotation(text, [destino, numeros], limits);
    assert.ok(result.ok, text);
    return result;
  };
  assert.equal(parse('1d20').notation, '1d20');
  assert.equal(parse(' D20 ').notation, 'd20');
  assert.equal(parse('2d6 + 3').notation, '2d6+3');
  assert.equal(parse('1d8-1+1d4').terms.length, 3);
  assert.equal(parse('1d%').terms[0]!.kind === 'dice' && (parse('1d%').terms[0] as { sides: number }).sides, 100);
  const keep = parse('4d6k3').terms[0] as { keep: { mode: string; n: number } };
  assert.deepEqual(keep.keep, { mode: 'alto', n: 3 });
  assert.deepEqual((parse('2d20kl1').terms[0] as { keep: unknown }).keep, { mode: 'bajo', n: 1 });
  assert.equal((parse('2d[destino]').terms[0] as { sides: number }).sides, 3);
});

test('dados: notaciones no válidas explican por qué', () => {
  const error = (text: string, max = limits) => {
    const result = parseNotation(text, [destino], max);
    assert.equal(result.ok, false, text);
    return (result as { error: string }).error;
  };
  assert.match(error(''), /Escribe/);
  assert.match(error('hola'), /No entiendo/);
  assert.match(error('2d1'), /de 2 a/);
  assert.match(error('1d1001'), /de 2 a/);
  assert.match(error('0d6'), /al menos un dado/);
  assert.match(error('3+4'), /ningún dado/);
  assert.match(error('2d6k3'), /no te puedes quedar/);
  assert.match(error('1d[nada]'), /No hay ningún dado/);
  assert.match(error('21d6'), /Como mucho 20 dados/);
  assert.match(error('5d6', { maxDice: 4 }), /Como mucho 4/);
  assert.match(error('1d6+'.repeat(11) + '1'), /términos|larga/);
  assert.match(error('1d6++2'), /No entiendo/);
});

test('dados: tiradas con sumas, restas y dados descartados', () => {
  const parsed = parseNotation('2d6+3', [], limits);
  assert.ok(parsed.ok);
  const result = rollTerms(parsed.terms, sequence(4, 2));
  assert.equal(result.total, 9);
  assert.equal(describeRoll(result), '[4, 2] + 3 = 9');

  const keep = parseNotation('4d6k3-1', [], limits);
  assert.ok(keep.ok);
  const kept = rollTerms(keep.terms, sequence(1, 5, 3, 6));
  assert.equal(kept.total, 13); // 5 + 3 + 6 - 1
  assert.deepEqual(kept.terminos[0]!.valores.map((d) => d.descartado), [true, false, false, false]);
  assert.equal(describeRoll(kept), '[(1), 5, 3, 6] − 1 = 13');

  const low = parseNotation('2d20kl1', [], limits);
  assert.ok(low.ok);
  assert.equal(rollTerms(low.terms, sequence(17, 4)).total, 4);
});

test('dados: dados propios con caras de texto o números', () => {
  const text = parseNotation('2d[destino]', [destino], limits);
  assert.ok(text.ok);
  const result = rollTerms(text.terms, sequence(1, 3));
  assert.equal(result.total, null);
  assert.deepEqual(result.terminos[0]!.valores.map((d) => d.cara), ['Éxito', 'Crítico']);
  assert.equal(describeRoll(result), '[Éxito, Crítico]');

  const fate = parseNotation('4d[fate]+1', [numeros], limits);
  assert.ok(fate.ok);
  assert.equal(rollTerms(fate.terms, sequence(1, 2, 3, 3)).total, 2); // -1 + 0 + 1 + 1 + 1
});

test('dados: el azar de verdad siempre cae dentro de las caras', () => {
  const parsed = parseNotation('20d6', [], limits);
  assert.ok(parsed.ok);
  for (let i = 0; i < 50; i++) {
    const result = rollTerms(parsed.terms);
    for (const die of result.terminos[0]!.valores) assert.ok(die.valor! >= 1 && die.valor! <= 6);
  }
});
