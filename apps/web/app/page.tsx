import { ForumHome } from '../components/ForumHome';
import { StatusPage } from '../components/StatusPage';
import { fetchTenant } from '../lib/server';

export const dynamic = 'force-dynamic';

// La misma dirección "/" es el estado de la plataforma en el panel central y la portada del foro
// en el host de una comunidad: lo decide la API según el host.
export default async function Home() {
  const tenant = await fetchTenant();
  if (tenant?.kind === 'community') return <ForumHome />;
  return <StatusPage />;
}
