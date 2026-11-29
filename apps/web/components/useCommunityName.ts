'use client';

import { useEffect, useState } from 'react';
import { api, type TenantInfo } from '../lib/api';

/** Nombre de la comunidad si el host es el de una; undefined en el panel central (o mientras carga). */
export function useCommunityName(): string | undefined {
  const [name, setName] = useState<string | undefined>();
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tenant = await api<TenantInfo>('/tenant');
      if (!cancelled && tenant.ok && tenant.data.kind === 'community') setName(tenant.data.community.name);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return name;
}
