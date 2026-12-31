import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { CityRegion, cityRegion } from './region';

export const BRAZILIAN_STATES = [
  ['AC','Acre'], ['AL','Alagoas'], ['AP','Amapá'], ['AM','Amazonas'],
  ['BA','Bahia'], ['CE','Ceará'], ['DF','Distrito Federal'], ['ES','Espírito Santo'],
  ['GO','Goiás'], ['MA','Maranhão'], ['MT','Mato Grosso'], ['MS','Mato Grosso do Sul'],
  ['MG','Minas Gerais'], ['PA','Pará'], ['PB','Paraíba'], ['PR','Paraná'],
  ['PE','Pernambuco'], ['PI','Piauí'], ['RJ','Rio de Janeiro'], ['RN','Rio Grande do Norte'],
  ['RS','Rio Grande do Sul'], ['RO','Rondônia'], ['RR','Roraima'], ['SC','Santa Catarina'],
  ['SP','São Paulo'], ['SE','Sergipe'], ['TO','Tocantins'],
] as const;

type Municipality = CityRegion & { ibgeCode: string };
const TTL = 24 * 60 * 60 * 1000;
const prefix = '@taquanto_municipalities_v1:';
const inFlight = new Map<string, Promise<Municipality[]>>();

function normalizeRows(rows: unknown, uf: string): Municipality[] {
  if (!Array.isArray(rows)) return [];
  const result = new Map<string, Municipality>();
  for (const row of rows) {
    if (!row || typeof row.name !== 'string' || row.uf !== uf) continue;
    const code = row.id ?? row.ibgeCode;
    if (typeof code !== 'string' || !/^\d{7}$/.test(code)) continue;
    const region = cityRegion(row.name, uf, code);
    if (region && region.key === row.key && region.ibgeCode) {
      result.set(code, { ...region, ibgeCode: code });
    }
  }
  return [...result.values()].sort((a,b) => a.name.localeCompare(b.name, 'pt-BR'));
}

async function fetchMunicipalities(uf: string): Promise<Municipality[]> {
  let cached: Municipality[] = [];
  try {
    const raw = await AsyncStorage.getItem(prefix + uf);
    if (raw) {
      const data = JSON.parse(raw);
      cached = normalizeRows(data.rows, uf);
      if (cached.length && Date.now() - data.fetchedAt < TTL) return cached;
    }
  } catch { /* A damaged or unavailable cache must not block the API. */ }
  try {
    const { data } = await apiClient.get('/api/v1/supermarkets/municipalities', { params: { uf }, timeout: 65000 });
    const rows = normalizeRows(data, uf);
    if (!rows.length) throw new Error('Municípios indisponíveis.');
    await AsyncStorage.setItem(prefix + uf, JSON.stringify({ fetchedAt: Date.now(), rows })).catch(() => {});
    return rows;
  } catch (error) {
    if (cached.length) return cached;
    throw error;
  }
}

export function getMunicipalities(uf: string): Promise<Municipality[]> {
  if (!BRAZILIAN_STATES.some(([code]) => code === uf)) return Promise.reject(new Error('UF inválida.'));
  const existing = inFlight.get(uf);
  if (existing) return existing;
  const request = fetchMunicipalities(uf).finally(() => inFlight.delete(uf));
  inFlight.set(uf, request);
  return request;
}
export const normalizeSearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
