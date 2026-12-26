type Listener = (barcode:string, uri:string)=>void;
const listeners = new Set<Listener>();
export function subscribePhotoPublished(listener:Listener):()=>void {
  listeners.add(listener);return()=>{listeners.delete(listener);};
}
export function publishPhoto(barcode:string,uri:string):void {
  for(const listener of listeners){try{listener(barcode,uri);}catch{/* A subscriber must not interrupt upload. */}}
}
