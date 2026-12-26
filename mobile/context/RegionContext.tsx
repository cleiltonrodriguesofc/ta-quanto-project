import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CityRegion, cityRegion, setActiveRegion } from '@/utils/region';
const KEY = 'taquanto_city_region';
type RegionState = { city: CityRegion | null; ready: boolean; choose: (city: CityRegion) => Promise<void> };
const RegionContext = createContext<RegionState>({ city: null, ready: true, choose: async () => {} });
export const useRegion = () => useContext(RegionContext);
export function RegionProvider({ children }: { children: React.ReactNode }) {
  const [city, setCity] = useState<CityRegion | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(KEY).then(value => {
      if (!active || !value) return;
      const data = JSON.parse(value);
      const region = cityRegion(data.name || '', data.uf || '', data.ibgeCode);
      setActiveRegion(region); setCity(region);
    }).catch(() => {}).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);
  const choose = async (region: CityRegion) => {
    await AsyncStorage.setItem(KEY, JSON.stringify(region));
    setActiveRegion(region); setCity(region);
  };
  return <RegionContext.Provider value={{ city, ready, choose }}>{children}</RegionContext.Provider>;
}
