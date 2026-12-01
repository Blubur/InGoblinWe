import { StatusPage } from '../../components/StatusPage';

export const dynamic = 'force-dynamic';

// Estado de la plataforma: web, API, PostgreSQL y Redis (antes era la portada en "/").
export default function Estado() {
  return <StatusPage />;
}
