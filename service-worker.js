const CACHE='studypdf-source-v17';
const CORE=[
  './','./index.html','./css/styles.css','./css/reader.css',
  './js/app.js','./js/db.js','./js/pdf-reader.js','./js/annotations.js',
  './js/media-manager.js','./manifest.webmanifest'
];
const CDN_ASSETS=[
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf_viewer.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js'
];
const WORKER_URL='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(CORE);
  const results=await Promise.allSettled(CDN_ASSETS.map(async url=>{
    const response=await fetch(url,{mode:'cors',cache:'reload'});
    if(!response.ok||response.type==='opaque')throw new Error('Could not cache '+url);
    await cache.put(url,response);
  }));
  const failed=results.filter(result=>result.status==='rejected');
  if(failed.length)console.warn('StudyPDF: some offline libraries could not be cached.',failed);
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith('studypdf-')&&key!==CACHE).map(key=>caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin===self.location.origin&&url.pathname.endsWith('/vendor/pdf.worker.min.js')){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE);
      const cached=await cache.match(WORKER_URL);
      if(cached)return cached;
      const response=await fetch(WORKER_URL,{mode:'cors'});
      if(response.ok)await cache.put(WORKER_URL,response.clone());
      return response;
    })());
    return;
  }
  const isApp=url.origin===self.location.origin;
  const isCDN=url.origin==='https://cdnjs.cloudflare.com'&&CDN_ASSETS.includes(url.href);
  if(!isApp&&!isCDN)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const cached=await cache.match(event.request);
    if(cached)return cached;
    try{
      const response=await fetch(event.request);
      if(response&&response.ok&&response.type!=='opaque')await cache.put(event.request,response.clone());
      return response;
    }catch(error){
      if(cached)return cached;
      throw error;
    }
  })());
});
