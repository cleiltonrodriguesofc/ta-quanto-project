import { useRegion } from '@/context/RegionContext';
import { useState, useEffect } from 'react';
import { getSupermarketsUseCase } from '@/src/application';
import { createSupermarket } from '@/utils/supermarketService';
import { Supermarket } from '@/types/supermarket';

export function useSupermarkets(enabled = true) {
  const { city } = useRegion();
  const [supermarkets, setSupermarkets] = useState<Supermarket[]>([]);
  const [nearestSupermarket, setNearestSupermarket] = useState<Supermarket | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setIsLoading(true);
    setError(null);
    setSupermarkets([]);
    void getSupermarketsUseCase.execute().then(data => {
      if (active) {
        setSupermarkets(data.filter(m => m.cityKey === city?.key) as unknown as Supermarket[]);
        setNearestSupermarket(null);
      }
    }).catch((err: Error) => {
      if (active) setError(err.message || 'Failed to fetch supermarkets');
    }).finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [city?.key, enabled]);

  const addSupermarket = async (name: string) => {
    const newMarket = await createSupermarket(name);
    setSupermarkets(prev => [...prev, newMarket as unknown as Supermarket]);
    return newMarket;
  };

  return { supermarkets, nearestSupermarket, isLoading, error, addSupermarket };
}
