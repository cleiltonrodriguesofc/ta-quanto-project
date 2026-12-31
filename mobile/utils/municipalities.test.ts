import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { BRAZILIAN_STATES, getMunicipalities } from './municipalities';
jest.mock('@/src/infrastructure/api/apiClient',()=>({apiClient:{get:jest.fn()}}));
const get = jest.mocked(apiClient.get);
const ma = {id:'2102325',name:'Buriticupu',uf:'MA',key:'buriticupu:MA'};
const ac = {id:'1200708',name:'Xapuri',uf:'AC',key:'xapuri:AC'};
beforeEach(async()=>{await AsyncStorage.clear();get.mockReset();});
it('supports all 27 states and caches each state separately',async()=>{
  expect(BRAZILIAN_STATES).toHaveLength(27);
  get.mockResolvedValueOnce({data:[ma]}).mockResolvedValueOnce({data:[ac]});
  const result = await getMunicipalities('MA');
  expect(result[0].ibgeCode).toBe(ma.id);
  expect(await getMunicipalities('MA')).toEqual(result);
  expect((await getMunicipalities('AC'))[0].ibgeCode).toBe(ac.id);
  expect(get).toHaveBeenCalledTimes(2);
});
it('uses stale official cache when the API is unavailable',async()=>{
  await AsyncStorage.setItem('@taquanto_municipalities_v1:MA',JSON.stringify({fetchedAt:0,rows:[ma]}));
  get.mockRejectedValueOnce(new Error('offline'));
  expect((await getMunicipalities('MA'))[0].ibgeCode).toBe(ma.id);
  get.mockRejectedValueOnce(new Error('offline'));
  await expect(getMunicipalities('AC')).rejects.toThrow();
});
it('rejects wrong-UF responses and invalid state',async()=>{
  get.mockResolvedValueOnce({data:[ac]});
  await expect(getMunicipalities('MA')).rejects.toThrow();
  await expect(getMunicipalities('XX')).rejects.toThrow();
  expect(get).toHaveBeenCalledTimes(1);
});
