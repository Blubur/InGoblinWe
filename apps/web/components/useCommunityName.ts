'use client';

import { useEffect, useState } from 'react';
import { api, type MaintenanceState, type TenantInfo } from '../lib/api';

/**
 * Nombre de la comunidad si el host es el de una (undefined en el panel central o mientras carga) y,
 * si la plataforma está en modo mantenimiento, su estado.
 */
export function useCommunityTenant(): { name?: string; maintenance?: MaintenanceState } {
  const [info, setInfo] = useState<{ name?: string; maintenance?: MaintenanceState }>({});
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tenant = await api<TenantInfo>('/tenant');
      if (!cancelled && tenant.ok && tenant.data.kind === 'community') {
        setInfo({ name: tenant.data.community.name, maintenance: tenant.data.maintenance });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return info;
}

/** Nombre de la comunidad si el host es el de una; undefined en el panel central (o mientras carga). */
export function useCommunityName(): string | undefined {
  return useCommunityTenant().name;
}
