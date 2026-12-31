import { ApiSupermarketRepository } from '../ApiSupermarketRepository';
import { apiClient } from '../apiClient';
jest.mock('../apiClient',()=>({apiClient:{post:jest.fn()}}));
jest.mock('@/utils/region',()=>({getActiveRegion:()=>({name:'Buriticupu',uf:'MA',ibgeCode:'2102325'})}));
const post = jest.mocked(apiClient.post);
beforeEach(()=>{post.mockReset();post.mockResolvedValue({data:{id:'store',name:'Rede'}});});
it('sends the selected municipality code rather than the active shopping city',async()=>{
  await new ApiSupermarketRepository().add({name:'Rede',cityName:'Xapuri',stateCode:'AC',municipalityCode:'1200708'});
  expect(post).toHaveBeenCalledWith('/api/v1/supermarkets/',expect.objectContaining({city_name:'Xapuri',state_code:'AC',municipality_code:'1200708'}));
});
it('uses the active municipality for quick registration',async()=>{
  await new ApiSupermarketRepository().add({name:'Rede'});
  expect(post).toHaveBeenCalledWith('/api/v1/supermarkets/',expect.objectContaining({city_name:'Buriticupu',state_code:'MA',municipality_code:'2102325'}));
});
