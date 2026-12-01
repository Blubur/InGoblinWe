// Copia las librerías CSS preinstaladas (y Tailwind para el navegador) a public/vendor/, para
// servirlas desde nuestra propia web: la personalización de cada comunidad elige una en
// config/theme.json. Se ejecuta antes de `next build` y `next dev`. Si falta alguna, avisa pero no
// para el build (esa librería simplemente no cargará).
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'public', 'vendor');
mkdirSync(out, { recursive: true });

/** nombre en theme.json → archivo de salida y candidatos dentro de node_modules (se unen si hay varios). */
const LIBRARIES = {
  bootstrap: { out: 'bootstrap.css', files: [['bootstrap/dist/css/bootstrap.min.css']] },
  bulma: { out: 'bulma.css', files: [['bulma/css/bulma.min.css', 'bulma/css/bulma.css']] },
  foundation: { out: 'foundation.css', files: [['foundation-sites/dist/css/foundation.min.css', 'foundation-sites/dist/css/foundation.css']] },
  uikit: { out: 'uikit.css', files: [['uikit/dist/css/uikit.min.css', 'uikit/dist/css/uikit.css']] },
  pure: { out: 'pure.css', files: [['purecss/build/pure-min.css', 'purecss/build/pure.css']] },
  milligram: { out: 'milligram.css', files: [['milligram/dist/milligram.min.css', 'milligram/dist/milligram.css']] },
  skeleton: { out: 'skeleton.css', files: [['skeleton-css/css/normalize.css'], ['skeleton-css/css/skeleton.css']] },
  pico: { out: 'pico.css', files: [['@picocss/pico/css/pico.min.css', '@picocss/pico/css/pico.css']] },
  spectre: { out: 'spectre.css', files: [['spectre.css/dist/spectre.min.css', 'spectre.css/dist/spectre.css']] },
  tailwind: { out: 'tailwind.js', files: [['@tailwindcss/browser/dist/index.global.js']] },
};

const missing = [];
for (const [name, library] of Object.entries(LIBRARIES)) {
  const parts = [];
  for (const candidates of library.files) {
    const found = candidates.map((file) => join(web, 'node_modules', file)).find((path) => existsSync(path));
    if (!found) {
      missing.push(`${name} (${candidates[0]})`);
      parts.length = 0;
      break;
    }
    parts.push(found);
  }
  if (parts.length === 0) continue;
  if (parts.length === 1) copyFileSync(parts[0], join(out, library.out));
  else writeFileSync(join(out, library.out), parts.map((path) => readFileSync(path, 'utf8')).join('\n'));
}

// El CSS base de Goblins (app/globals.css) se sirve como archivo aparte, /goblins-base.css, para que
// una comunidad pueda quitarlo de sus páginas (config/theme.json → "cssBase": false). En `next dev`,
// los cambios en globals.css se ven al reiniciar.
copyFileSync(join(web, 'app', 'globals.css'), join(web, 'public', 'goblins-base.css'));

if (missing.length) console.warn(`[librerías] No se encontraron: ${missing.join(', ')}`);
else console.log(`[librerías] ${Object.keys(LIBRARIES).length} copiadas en public/vendor/`);
