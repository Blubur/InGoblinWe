import { ForumHome } from '../components/ForumHome';
import { LandingPage } from '../components/LandingPage';
import { fetchTenant } from '../lib/server';

export const dynamic = 'force-dynamic';

// La misma dirección "/" es la página principal de la plataforma en el host central y la
// portada del foro en el host de una comunidad: lo decide la API según el host.
// El estado de la infraestructura (antes en "/") ahora está en /estado.
export default async function Home() {
  const tenant = await fetchTenant();
  if (tenant?.kind === 'community') return <ForumHome />;
  return <LandingPage />;
}
