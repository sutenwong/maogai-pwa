const stores=['questions','attempts','favorites','mastery','settings','syncMeta']
let db
export const tables=stores.slice(1,5)
export const uuid=()=>crypto.randomUUID()
export function openDB(){
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open('maogai:'+new URL('.',import.meta.url).pathname,1)
    r.onupgradeneeded=()=>stores.forEach(k=>r.result.createObjectStore(k,{keyPath:'id'}))
    r.onsuccess=()=>{db=r.result;db.onversionchange=()=>db.close();resolve()}
    r.onerror=()=>reject(r.error)
  })
}
export function transaction(names,run,write=true){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(names,write?'readwrite':'readonly')
    const s=Object.fromEntries(names.map(k=>[k,tx.objectStore(k)]))
    tx.oncomplete=()=>resolve()
    tx.onabort=()=>reject(tx.error||Error('本地事务失败'))
    try{run(s)}catch(e){tx.abort();reject(e)}
  })
}
export async function read(names=stores){
  const out={}
  await transaction(names,s=>names.forEach(k=>{
    const r=s[k].getAll()
    r.onsuccess=()=>out[k]=r.result
  }),false)
  return out
}
export const meta=rows=>Object.fromEntries(rows.map(r=>[r.id,r.value]))
export const putMeta=(s,id,value)=>s.syncMeta.put({id,value})
export const config=async()=>meta((await read(['syncMeta'])).syncMeta)
export const setConfig=obj=>transaction(['syncMeta'],s=>Object.entries(obj).forEach(([k,v])=>putMeta(s,k,v)))
export async function save(changes){
  await transaction([...tables,'syncMeta'],s=>{
    for(const [k,row] of Object.entries(changes)){
      if(k==='attempts')s.attempts.add(row)
      else s[k].put({...row,updatedAt:new Date().toISOString(),revision:uuid()})
    }
    putMeta(s,'dirty',uuid())
  })
}
export const newer=(a,b)=>!b||a.updatedAt>b.updatedAt||(a.updatedAt===b.updatedAt&&a.revision>b.revision)
export async function merge(remote){
  await transaction(tables,s=>{
    for(const k of tables)for(const item of remote[k]){
      const req=s[k].get(item.id)
      req.onsuccess=()=>{
        if(!req.result||(k!=='attempts'&&newer(item,req.result)))s[k].put(item)
      }
    }
  })
}
export async function updateBank(){
  const load=async path=>{
    const r=await fetch('./data/'+path+'.json',{cache:'no-store'})
    if(!r.ok)throw Error('无法获取题库')
    return r.json()
  }
  const info=await load('question-bank-meta')
  if(info.schemaVersion!==1||!Number.isInteger(info.bankVersion))throw Error('题库版本不兼容')
  if((await config()).bankVersion>=info.bankVersion)return
  const rows=await load('questions')
  if(!rows.length||rows.length!==info.questionCount||new Set(rows.map(q=>q.id)).size!==rows.length||
     rows.some(q=>!q.id||!q.chapter||!['single','multiple','judge'].includes(q.type)||!Array.isArray(q.answer)||!q.options))
    throw Error('题库校验失败')
  await transaction(['questions','syncMeta'],s=>{
    const r=s.syncMeta.get('bankVersion')
    r.onsuccess=()=>{
      if(r.result?.value>=info.bankVersion)return
      s.questions.clear()
      rows.forEach((q,order)=>s.questions.put({...q,order}))
      putMeta(s,'bankVersion',info.bankVersion)
    }
  })
}
