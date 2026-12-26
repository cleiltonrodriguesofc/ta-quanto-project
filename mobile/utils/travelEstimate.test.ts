import {distanceKm,estimateTrip,parseNonnegative} from './travelEstimate';
test('round trip uses unique stores and rejects missing coordinates',()=>{
 const origin={latitude:0,longitude:0};const a={store_id:'a',latitude:0,longitude:0.01};
 expect(distanceKm(origin,origin)).toBe(0);
 expect(estimateTrip(origin,[a,a])).toBeCloseTo(2.224,2);
 expect(estimateTrip(origin,[a,{store_id:'b'}])).toBeNull();
 expect(parseNonnegative('0,80')).toBe(.8);
 expect(parseNonnegative('')).toBeNull();
 expect(parseNonnegative('-2')).toBeNull();
});
