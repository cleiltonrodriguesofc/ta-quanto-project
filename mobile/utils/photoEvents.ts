type Listener = (barcode:string, uri:string)=>void;
const listeners = new Set<Listener>();
export function subscribePhotoPublished(listener:Listener):()=>void {
  listeners.add(listener);return()=>{listeners.delete(listener);};
}
export function publishPhoto(barcode:string,uri:string):void {
  for(const listener of listeners){try{listener(barcode,uri);}catch{/* A subscriber must not interrupt upload. */}}
}

type PriceListener = (barcode: string) => void;
const priceListeners = new Set<PriceListener>();
export function subscribePriceSynced(listener: PriceListener): () => void {
  priceListeners.add(listener);
  return () => { priceListeners.delete(listener); };
}
export function publishPriceSynced(barcode: string): void {
  for (const listener of priceListeners) { try { listener(barcode); } catch {} }
}
