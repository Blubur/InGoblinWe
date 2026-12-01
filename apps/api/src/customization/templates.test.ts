import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTemplate, templateReferences, translateTemplate } from './templates';

test('plantillas: las etiquetas en español se traducen a Liquid', () => {
  assert.equal(translateTemplate('{% si usuario.es_admin y foro.temas > 0 %}a{% sinosi x o z %}b{% sino %}c{% finsi %}'),
    '{% if usuario.es_admin and foro.temas > 0 %}a{% elsif x or z %}b{% else %}c{% endif %}');
  assert.equal(translateTemplate('{%- para tema en ultimos_temas limite:3 invertido -%}{{ tema.titulo }}{%- finpara -%}'),
    '{%- for tema in ultimos_temas limit:3 reversed -%}{{ tema.titulo }}{%- endfor -%}');
  // Las palabras dentro de comillas no se tocan, ni las variables.
  assert.equal(translateTemplate('{% si nombre == "o y" %}{{ y }}{% finsi %}'), '{% if nombre == "o y" %}{{ y }}{% endif %}');
  assert.equal(translateTemplate('{% asignar n = 3 %}{% comentario %}x{% fincomentario %}'), '{% assign n = 3 %}{% comment %}x{% endcomment %}');
  // El inglés sigue valiendo.
  assert.equal(translateTemplate('{% if a %}{% endif %}'), '{% if a %}{% endif %}');
});

test('plantillas: se comprueba la sintaxis con su línea', async () => {
  assert.equal(await checkTemplate('<p>sin variables</p>'), null);
  assert.equal(await checkTemplate('{% si a %}{{ a | mayusculas | plural: "x", "y" }}{% finsi %}'), null);
  const unclosed = await checkTemplate('<p>\n{% si a %}\nsin cerrar');
  assert.ok(unclosed);
  const filter = await checkTemplate('{{ a | inventado }}');
  assert.ok(filter && /inventado/.test(filter.message));
});

test('plantillas: incluir, extender y bloque se traducen a include, layout y block', () => {
  assert.equal(translateTemplate('{% incluir "tarjeta" %}'), '{% include "componentes/tarjeta" %}');
  assert.equal(
    translateTemplate("{%- incluir 'tarjeta' titulo: tema.titulo, destacado: verdadero, y: 2 -%}"),
    '{%- include "componentes/tarjeta", titulo: tema.titulo, destacado: true, y: 2 -%}',
  );
  assert.equal(translateTemplate('{% incluir "t", texto: "verdadero" %}'), '{% include "componentes/t", texto: "verdadero" %}');
  assert.equal(
    translateTemplate('{% extender "base" %}{% bloque contenido %}hola{% finbloque %}'),
    '{% layout "layouts/base" %}{% block contenido %}hola{% endblock %}',
  );
});

test('plantillas: se encuentran los componentes y layouts que usa una plantilla', () => {
  const refs = templateReferences('{% extender "base" %}\n{% incluir "tarjeta" a: 1 %}\n{% include "componentes/x" %}\n{% incluir nombre %}\n{% layout none %}');
  assert.deepEqual(
    refs.map((r) => [r.key, r.line, Boolean(r.dynamic)]),
    [
      ['layouts/base', 1, false],
      ['componentes/tarjeta', 2, false],
      ['componentes/x', 3, false],
      ['nombre', 4, true],
    ],
  );
});

test('plantillas: lo que hay dentro de un comentario no cuenta como uso', () => {
  const refs = templateReferences('{% comentario %}\nusa {% incluir "a" %}\n{% fincomentario %}\n{% incluir "b" %}');
  assert.deepEqual(refs.map((r) => [r.key, r.line]), [['componentes/b', 4]]);
});
