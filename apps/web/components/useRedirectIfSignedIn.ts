'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api, setCsrfToken, type Me, type TenantInfo } from '../lib/api';

/**
 * En /login y /register: si ya hay sesión en este host, lleva al inicio de la
 * comunidad (o al panel central) en lugar de mostrar el formulario. Así no se
 * envía un segundo login con la sesión abierta, que la API rechaza por CSRF.
 * Con ?vista-previa (abierta desde Personalización) no redirige: es para ver la plantilla.
 */
export function useRedirectIfSignedIn(): void {
  const router = useRouter();
  useEffect(() => {
    // Vista previa de las plantillas de login o registro abierta desde Personalización: se queda.
    if (new URLSearchParams(window.location.search).has('vista-previa')) return;
    let cancelled = false;
    (async () => {
      const [tenant, me] = await Promise.all([api<TenantInfo>('/tenant'), api<Me>('/auth/me')]);
      if (cancelled || !me.ok) return;
      setCsrfToken(me.data.csrfToken);
      router.replace(tenant.ok && tenant.data.kind === 'community' ? '/' : '/panel');
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);
}
