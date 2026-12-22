import {cityRegion, setActiveRegion, inActiveRegion, basketOwnerKey} from './region';
afterEach(()=>setActiveRegion(null));
test('normalizes municipality and state, separates cities and unclassified records',()=>{
  const city=cityRegion(' São José ','Acre')!;
  expect(city.key).toBe('sao-jose:AC');
  expect(cityRegion('São José','MA')?.key).not.toBe(city.key);
  expect(cityRegion('Xapuri','XX')).toBeNull();
  setActiveRegion(city);
  expect(inActiveRegion({cityKey:'sao-jose:AC'})).toBe(true);
  expect(inActiveRegion({cityKey:'sao-jose:MA'})).toBe(false);
  expect(inActiveRegion({})).toBe(false);
  expect(basketOwnerKey('me')).toBe('me:city:sao-jose:AC');
});
