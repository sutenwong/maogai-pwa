const prefix='mg:'+self.registration.scope+':'
const name=prefix+'ba86da017270ea91'
const files=['./','./index.html','./guide.html','./app.js','./style.css','./db.js','./sync.js','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png','./landscape.svg','./data/questions.json','./data/question-bank-meta.json']
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const c=await caches.open(name)
  await c.addAll(files.map(url=>new Request(url,{cache:'reload'})))
  await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==name)await caches.delete(key)
  await self.clients.claim()
})()))
self.addEventListener('fetch',e=>{
  const r=e.request
  if(r.method!=='GET'||!r.url.startsWith(self.registration.scope))return
  const path='./'+r.url.slice(self.registration.scope.length).split('?')[0]
  if(!files.includes(path))return
  e.respondWith((async()=>{
    const cache=await caches.open(name)
    const hit=await cache.match(path)
    if(hit&&!path.startsWith('./data/'))return hit
    try{
      const res=await fetch(r)
      if(res.ok){
        if(path.startsWith('./data/'))await cache.put(path,res.clone())
        return res
      }
      return hit||res
    }catch(e){if(hit)return hit;throw e}
  })())
})
