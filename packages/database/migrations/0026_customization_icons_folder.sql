-- Personalización: carpeta icons/ para los iconos SVG propios de cada comunidad (documento
-- unificado 8.1). Se usan en las plantillas con {{ "nombre" | icono }}; al publicar se sanean.

ALTER TABLE customization_files DROP CONSTRAINT customization_files_path_check;
ALTER TABLE customization_files ADD CONSTRAINT customization_files_path_check CHECK (
  char_length(path) BETWEEN 3 AND 200
  AND path ~ '^(templates|styles|scripts|config|pages|icons)(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+\.(html|css|scss|js|json|md|svg|txt)$'
  AND path !~ '\.\.'
);
