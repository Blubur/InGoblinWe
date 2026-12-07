import * as path from 'node:path';

/** apps/api/openapi.json, visto desde src/, dist/ o dist-test/ (todos dos niveles por debajo). */
export const SPEC_FILE = path.resolve(__dirname, '..', '..', 'openapi.json');
