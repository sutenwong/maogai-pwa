import {config,setConfig,uuid,read,meta,tables,merge,newer,transaction,putMeta} from './db.js'

const api='https://api.github.com/gists'
const blank=()=>Object.fromEntries(tables.map(k=>[k,[]]))
async function request(token,id='',method='GET',body){
  if(!token||!/^([a-f0-9]{5,64})?$/i.test(id))throw Error('检查 Token 和 Gist ID')
  const ac=new AbortController(), timer=setTimeout(()=>ac.abort(),20000)
  try{
    const res=await fetch(api+(id?'/'+id:''),{method,cache:'no-store',signal:ac.signal,
      headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined})
    if(!res.ok)throw Error('GitHub '+res.status+'，请检查凭据和权限')
    return await res.json()
  }finally{clearTimeout(timer)}
}
function validate(g){
  if(g.public!==false||!g.files)throw Error('请使用 Secret Gist')
  if(g.truncated)throw Error('Gist 文件列表不完整')
}
export async function test(token,id){
  if(!id){
    const res=await fetch('https://api.github.com/user',{headers:{Authorization:'Bearer '+token},cache:'no-store'})
    if(!res.ok)throw Error('Token 验证失败')
  }else validate(await request(token,id))
}
export async function connect(token,id){
  if(!token)throw Error('请输入 Token')
  if(!id){
    const gist=await request(token,'','POST',{public:false,description:'毛概练习进度',
      files:{'maogai-v1.json':{content:'{"schema":1}'}}})
    validate(gist)
    id=gist.id
  }else await test(token,id)
  const c=await config()
  await setConfig({token,gist:id,device:c.device||uuid(),epoch:uuid(),dirty:uuid(),lastSync:c.gist===id?c.lastSync:null})
  schedule(0)
  return id
}
export async function disconnect(){
  clearTimeout(timer)
  await setConfig({token:null,gist:null,lastSync:null,epoch:uuid()})
  status('')
}
function decode(g){
  validate(g)
  const result=blank()
  for(const [name,file] of Object.entries(g.files)){
    if(!/^mg-[a-f\d-]+-\d+\.json$/i.test(name))continue
    if(file.truncated||!file.content)throw Error('远端文件不完整，已暂停写入')
    const obj=JSON.parse(file.content)
    if(obj.schema!==1)throw Error('远端版本不兼容')
    for(const k of tables){
      if(!Array.isArray(obj[k]))throw Error('进度数据异常')
      for(const row of obj[k]){
        if(typeof row.id!=='string'||!row.id)throw Error('进度 ID 异常')
        if(k==='attempts'){
          if(typeof row.questionId!=='string'||!Array.isArray(row.selected)||typeof row.correct!=='boolean'||!Number.isFinite(Date.parse(row.createdAt)))throw Error('答题记录异常')
        }else{
          if(!Number.isFinite(Date.parse(row.updatedAt))||typeof row.revision!=='string')throw Error('时间标记异常')
          if(k==='favorites'&&typeof row.value!=='boolean'||k==='mastery'&&![0,1,2].includes(row.value))throw Error('状态异常')
          if(k==='settings'){
            if(row.id!=='session')continue
            const v=row.value
            if(v&&(!Array.isArray(v.ids)||!Number.isInteger(v.index)||typeof v.title!=='string'))throw Error('练习进度异常')
          }
        }
        result[k].push(row)
      }
    }
  }
  return result
}
// Each installation patches only its own files. Full local snapshots also allow migration to a new gist.
function encode(data,device){
  const files={}
  let page=blank(),size=0,i=0
  function flush(){
    files['mg-'+device+'-'+(i++)+'.json']={content:JSON.stringify({schema:1,...page})}
    page=blank();size=0
  }
  for(const k of tables)for(const row of data[k]){
    const bytes=new TextEncoder().encode(JSON.stringify(row)).length+1
    if(bytes>700000)throw Error('进度单条过大')
    if(size+bytes>700000)flush()
    page[k].push(row);size+=bytes
  }
  flush()
  return files
}
let timer,busy=false,again=false,failures=0
export let message=''
function status(m){
  message=m
  window.dispatchEvent(new Event('syncstatus'))
}
export function schedule(delay=2200){
  clearTimeout(timer)
  timer=setTimeout(sync,delay)
}
export async function sync(){
  if(busy){again=true;return}
  busy=true
  try{
    const c=await config()
    if(!c.token||!c.gist)return
    if(!navigator.onLine)throw Error('离线')
    status('同步中…')
    const gist=await request(c.token,c.gist)
    const remote=decode(gist)
    if((await config()).epoch!==c.epoch)return
    await merge(remote)
    window.dispatchEvent(new Event('pulled'))
    const data=await read([...tables,'syncMeta'])
    const snapshot=meta(data.syncMeta)
    if(snapshot.epoch!==c.epoch)return
    const missing=tables.some(k=>{
      const seen=new Map()
      for(const row of remote[k])if(!seen.has(row.id)||k!=='attempts'&&newer(row,seen.get(row.id)))seen.set(row.id,row)
      return data[k].some(row=>!seen.has(row.id)||k!=='attempts'&&newer(row,seen.get(row.id)))
    })
    if(missing)await request(c.token,c.gist,'PATCH',{files:encode(data,c.device)})
    await transaction(['syncMeta'],s=>{
      const r=s.syncMeta.getAll()
      r.onsuccess=()=>{
        const now=meta(r.result)
        if(now.epoch!==c.epoch)return
        if(now.dirty===snapshot.dirty)putMeta(s,'dirty',null)
        else again=true
        putMeta(s,'lastSync',new Date().toISOString())
      }
    })
    failures=0;status('')
  }catch(e){
    status((e instanceof TypeError?'网络不可用':e.message)+'，稍后重试')
    schedule(Math.min(300000,3000*2**Math.min(7,failures++)))
  }finally{
    busy=false
    if(again){again=false;schedule(500)}
  }
}
window.addEventListener('online',()=>schedule(0))
document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(300)})
