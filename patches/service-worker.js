const CACHE='studypdf-shell-v2';
const CORE=['./','./index.html','./css/styles.css','./css/reader.css','./js/app.js','./js/db.js','./js/pdf-reader.js','./js/annotations.js','./js/media-manager.js','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(CORE);await self.skipWaiting();})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(key=>key.startsWith('studypdf-shell-')&&key!==CACHE).map(key=>caches.delete(key)));await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const url=new URL(event.request.url);
 if(url.origin!==self.location.origin)return;
 event.respondWith((async()=>{
  try{
   const response=await fetch(event.request,{cache:'no-store'});
   if(response&&response.ok){const cache=await caches.open(CACHE);cache.put(event.request,response.clone());}
   return response;
  }catch(error){
   const cached=await caches.match(event.request);
   if(cached)return cached;
   throw error;
  }
 })());
});
