export type Coordinates = {latitude:number;longitude:number};
export type StorePoint = {store_id:string;latitude?:number|null;longitude?:number|null};
export function distanceKm(a:Coordinates,b:Coordinates):number {
  const rad=Math.PI/180;
  const dLat=(b.latitude-a.latitude)*rad,dLon=(b.longitude-a.longitude)*rad;
  const h=Math.sin(dLat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dLon/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
const valid=(p:StorePoint)=>typeof p.latitude==='number'&&Number.isFinite(p.latitude)&&Math.abs(p.latitude)<=90&&typeof p.longitude==='number'&&Number.isFinite(p.longitude)&&Math.abs(p.longitude)<=180;
/** Round trip, approximate nearest-neighbor straight-line path; not road navigation. */
export function estimateTrip(origin:Coordinates,lines:StorePoint[]):number|null {
  const stores=[...new Map(lines.map(line=>[line.store_id,line])).values()];
  if (!stores.length||stores.some(p=>!valid(p)))return null;
  const remaining=stores.map(p=>({latitude:p.latitude!,longitude:p.longitude!}));
  let current=origin,total=0;
  while(remaining.length){let best=0;for(let i=1;i<remaining.length;i++)if(distanceKm(current,remaining[i])<distanceKm(current,remaining[best]))best=i;
    const next=remaining.splice(best,1)[0];total+=distanceKm(current,next);current=next;}
  return total+distanceKm(current,origin);
}
export function parseNonnegative(text:string):number|null {
  const clean=text.trim().replace(',','.');
  if (!/^\d+(?:\.\d{1,3})?$/.test(clean))return null;
  const value=Number(clean);return Number.isFinite(value)&&value>=0&&value<=10000?value:null;
}
