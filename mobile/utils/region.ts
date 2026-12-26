export interface CityRegion { name: string; uf: string; key: string; ibgeCode?: string }
const states = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
const names = "acre|alagoas|amapa|amazonas|bahia|ceara|distrito-federal|espirito-santo|goias|maranhao|mato-grosso|mato-grosso-do-sul|minas-gerais|para|paraiba|parana|pernambuco|piaui|rio-de-janeiro|rio-grande-do-norte|rio-grande-do-sul|rondonia|roraima|santa-catarina|sao-paulo|sergipe|tocantins".split("|");
const slug = (v: string) => v.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export function cityRegion(name: string, state: string, ibgeCode?: string): CityRegion | null {
  const uf = states.includes(state.trim().toUpperCase()) ? state.trim().toUpperCase() : states[names.indexOf(slug(state))];
  const key = slug(name);
  if (!uf || !key || key.length > 120 || name.trim().length > 120) return null;
  return { name: name.trim(), uf, key: key + ':' + uf, ...(ibgeCode && /^\d{7}$/.test(ibgeCode) ? {ibgeCode} : {}) };
}
let active: CityRegion | null = null;
export const setActiveRegion = (region: CityRegion | null) => { active = region; };
export const getActiveRegion = () => active;
export const inActiveRegion = (value: { cityKey?: string }) => !active || value.cityKey === active.key;
export const basketOwnerKey = (owner?: string) => active ? (owner || 'guest') + ':city:' + active.key : owner;
export async function detectRegion(): Promise<CityRegion | null> {
  const Location = await import('expo-location');
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return null;
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  const [address] = await Location.reverseGeocodeAsync(position.coords);
  if (!address || (address.isoCountryCode && address.isoCountryCode !== 'BR')) return null;
  return cityRegion(address.city || address.subregion || '', address.region || '');
}
