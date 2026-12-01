import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTemplate, translateTemplate } from './templates';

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
