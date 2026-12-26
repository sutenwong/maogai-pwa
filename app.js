import {openDB,read,save,meta,updateBank,uuid} from './db.js'
import * as cloud from './sync.js'
const app=document.querySelector('#app'), notice=document.querySelector('#notice')
const icons={
 book:'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20',
 shuffle:'M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3q2 0 4-3m4-6q2-3 4-3h3m-3-3 3 3-3 3',
 wrong:'M15 3H5v18h14V7l-4-4Zm0 0v5h4m-9 4 4 5m0-5-4 5',
 star:'M12 3l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
 gear:'M10 2h4l.7 2.8 2.5 1.5 2.8-.8 2 3.5-2.1 2v2l2.1 2-2 3.5-2.8-.8-2.5 1.5L14 22h-4l-.7-2.8-2.5-1.5-2.8.8L2 15l2.1-2v-2L2 9l2-3.5 2.8.8 2.5-1.5ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
 next:'M5 12h14m-6-6 6 6-6 6',back:'M19 12H5m6-6-6 6 6 6',go:'M9 6l6 6-6 6',yes:'M4 12l5 5L20 6',no:'M6 6l12 12M6 18 18 6',
 chart:'M5 19v-5m7 5V5m7 14V9',cloud:'M6 18a5 5 0 010-10 7 7 0 0113 2 4 4 0 010 8Z'}
const ic=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[k]+'"/></svg>'
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const labels={single:'单选',multiple:'多选',judge:'判断'}
const filters={all:'全部题目',wrong:'未掌握错题',ever:'历史错题',fav:'收藏题',fresh:'未做题',learning:'未掌握题'}
const ranks=['未掌握','已掌握']
const APP_VERSION='2026.12.26'
const CHANGELOG=[
  '全题库 604 道题新增答案解析：答错自动展开解析，答对可点击「查看解析」，学习模式直接显示',
  '新增独立「选项乱序」开关（支持单选与多选，判断题保持原序）',
  '答题页新增「上一题」按钮、完成页新增「返回上一题」，点快也能回看',
  '答题偏好新增「单选/判断自动提交跳转」与「多选题答对自动跳转」开关',
  '新增「学习模式」，可直接高亮显示正确答案，支持随时切换',
  '新增「掌握判定」设置（做对 1/2/3 次自动掌握或仅手动），简化为「未掌握 / 已掌握」',
  '优化离线缓存更新机制，后续新版本会自动刷新生效'
]
const seenVersionKey='mg:seenVersion'
function getSeenVersion(){try{return localStorage.getItem(seenVersionKey)||''}catch{return APP_VERSION}}
function markSeenVersion(){try{localStorage.setItem(seenVersionKey,APP_VERSION)}catch{}}
let showChangelog=getSeenVersion()!==APP_VERSION
let rows=[],index,attempts,fav,master,masterMeta={},wrong,done,cfg,session,active,selection=[],page='home',form,loading=false
let toastTimer,showHistory=false,bankPending=false
const optShuffleKey='mg:shuffleOptions'
const autoNextKey='mg:autoNext'
const autoNextMultiKey='mg:autoNextMulti'
const masteryTargetKey='mg:masteryTarget'
let autoNextTimer
function getOptShuffle(){try{return localStorage.getItem(optShuffleKey)==='1'}catch{return false}}
function setOptShuffle(v){try{localStorage.setItem(optShuffleKey,v?'1':'0')}catch{}}
function getAutoNext(){try{return localStorage.getItem(autoNextKey)==='1'}catch{return false}}
function setAutoNext(v){try{localStorage.setItem(autoNextKey,v?'1':'0')}catch{}}
function getAutoNextMulti(){try{return localStorage.getItem(autoNextMultiKey)==='1'}catch{return false}}
function setAutoNextMulti(v){try{localStorage.setItem(autoNextMultiKey,v?'1':'0')}catch{}}
function getMasteryTarget(){try{const v=Number(localStorage.getItem(masteryTargetKey));return [0,1,2,3].includes(v)?v:1}catch{return 1}}
function setMasteryTarget(v){try{if([0,1,2,3].includes(v))localStorage.setItem(masteryTargetKey,String(v))}catch{}}
function clearAutoNext(){clearTimeout(autoNextTimer);autoNextTimer=null}
function optionOrder(q,s){
  const keys=Object.keys(q.options)
  if(!s?.shuffleOptions||q.type==='judge'||keys.length<2)return keys
  let h=2166136261>>>0
  const seed=(s.optionSeed||1)+':'+q.id
  for(let i=0;i<seed.length;i++){h^=seed.charCodeAt(i);h=Math.imul(h,16777619)>>>0}
  const rand=()=>{h^=h<<13;h^=h>>>17;h^=h<<5;return (h>>>0)/4294967296}
  const out=keys.slice()
  for(let i=out.length-1;i>0;i--){
    const j=Math.floor(rand()*(i+1));[out[i],out[j]]=[out[j],out[i]]
  }
  return out
}
function toast(text){notice.textContent=text;clearTimeout(toastTimer);toastTimer=setTimeout(()=>notice.textContent='',3500)}
function status(){
  const el=document.querySelector('#status')
  if(el)el.textContent=!cfg.token?'仅本机':cloud.message||(cfg.dirty?'待同步':'已同步')
  const details=document.querySelector('#details')
  if(details)details.textContent=(cfg.dirty?'有待同步修改':'无待同步修改')+' · '+(cfg.lastSync?'上次成功 '+new Date(cfg.lastSync).toLocaleString():'尚未同步')+' '+cloud.message
}
async function refresh(reloadBank=false){
  const d=await read(reloadBank||!index?undefined:['attempts','favorites','mastery','settings','syncMeta'])
  if(d.questions){
    rows=d.questions.filter(q=>q.enabled!==false).sort((a,b)=>a.order-b.order)
    index=new Map(rows.map(q=>[q.id,q]))
  }
  attempts=d.attempts.filter(a=>index.has(a.questionId)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt))
  wrong=new Set(attempts.filter(a=>!a.correct).map(a=>a.questionId))
  done=new Set(attempts.map(a=>a.questionId))
  fav=meta(d.favorites);master=meta(d.mastery);masterMeta=Object.fromEntries(d.mastery.map(r=>[r.id,r]));cfg=meta(d.syncMeta)
  session=normalize(meta(d.settings).session)
}
function normalize(v){
  if(!v)return null
  const ids=v.ids.filter(id=>index.has(id))
  if(!ids.length)return null
  const id=v.ids[v.index],pos=ids.indexOf(id)
  const answers=Object.fromEntries(Object.entries(v.answers||{}).filter(([qid])=>index.has(qid)))
  const nextPos=pos<0?Math.min(ids.length-1,v.ids.slice(0,v.index).filter(i=>index.has(i)).length):pos
  const curId=ids[nextPos]
  return {...v,ids,index:nextPos,answers,studyMode:!!v.studyMode,shuffleOptions:!!v.shuffleOptions,optionSeed:Number.isInteger(v.optionSeed)?v.optionSeed:0,answerId:pos<0?(answers[curId]||null):(v.answerId||answers[curId]||null)}
}
async function commit(changes){
  await save(changes)
  cloud.schedule()
  await refresh()
}
const chapters=()=>[...new Set(rows.map(q=>q.chapter))]
const rate=(n,d)=>d?Math.round(n*100/d)+'%':'—'
const count=(rs,set)=>rs.filter(q=>set.has(q.id)).length
const accuracy=a=>rate(a.filter(x=>x.correct).length,a.length)
const bar=(n,d)=>'<progress max="'+(d||1)+'" value="'+n+'"></progress>'
const btn=(action,text,cls='',disabled=false)=>'<button class="'+cls+'" data-act="'+esc(action)+'"'+(disabled?' disabled':'')+'>'+text+'</button>'
const head=title=>'<header>'+btn('home',ic('back')+' 首页')+'<strong>'+esc(title)+'</strong>'+btn('settings',ic('gear')+'<span class="sr">设置</span>')+'</header>'
function pool(f){
  return rows.filter(({id})=>({all:true,wrong:wrong.has(id)&&master[id]!==2,ever:wrong.has(id),fav:!!fav[id],fresh:!done.has(id),learning:master[id]!==2})[f])
}
function stats(){
  const today=new Date().toDateString()
  const items=[['已做题目',done.size],['未做题目',rows.length-done.size],['答题正确率',accuracy(attempts)],['今日答题',attempts.filter(a=>new Date(a.createdAt).toDateString()===today).length],['历史错题',wrong.size],['收藏题目',pool('fav').length],['已掌握',rows.filter(q=>master[q.id]===2).length],['总题数',rows.length]]
  return '<div class="metrics">'+items.map(([k,v])=>'<div><b>'+v+'</b><small>'+k+'</small></div>').join('')+'</div>'
}
function chapterList(){
  return '<section class="chapters"><div class="line caption"><span>章节</span><span>已做 / 总数</span><span>正确率</span><i></i></div>'+chapters().map((c,i)=>{
    const rs=rows.filter(q=>q.chapter===c),n=count(rs,done)
    return btn('chapter:'+i,'<b>'+esc(c)+'</b><span>'+bar(n,rs.length)+n+' / '+rs.length+'</span><span>'+accuracy(attempts.filter(a=>index.get(a.questionId).chapter===c))+'</span>'+ic('go'),'line')
  }).join('')+'</section>'
}
const guideLink='<a href="./guide.html" class="guide-link">使用说明'+ic('go')+'</a>'
function home(){
  const q=session&&index.get(session.ids[session.index])
  return '<header><strong class="brand"><img src="./icon.svg" alt="">毛概练习</strong>'+guideLink+btn('settings',ic('cloud')+'<small id="status"></small><i></i>'+ic('gear')+'<span class="sr">设置</span>','sync')+'</header>'+
  '<section class="hero"><div><small>'+(q?esc(session.title):'毛泽东思想和中国特色社会主义理论体系概论')+'</small><h1>'+(q?'继续刷题':'开始刷题')+'</h1><p>'+(q?esc(q.chapter)+' · '+labels[q.type]+'第 '+esc(q.source_no)+' 题 · '+(session.index+1)+' / '+session.ids.length:'从导论开始 · 共 '+rows.length+' 题')+'</p>'+btn('resume',(q?'继续练习':'顺序练习')+ic('next'),'primary')+'</div></section>'+
  '<nav>'+[['setup','book','章节刷题'],['random','shuffle','随机刷题'],['wrong','wrong','错题',wrong.size],['fav','star','收藏',pool('fav').length]].map(([a,i,t,n])=>btn(a,'<i>'+ic(i)+'</i><span>'+t+(n!=null?'<em>'+n+'</em>':'')+'</span>')).join('')+'</nav>'+
  '<div class="heading"><h2>学习进度</h2>'+btn('stats','详细统计'+ic('go'),'muted')+'</div><section class="overview"><div><strong>'+done.size+' <small>/ '+rows.length+' 题</small></strong><b>'+rate(done.size,rows.length)+'</b></div>'+bar(done.size,rows.length)+
  '<div class="summary">今日答题 <b>'+attempts.filter(a=>new Date(a.createdAt).toDateString()===new Date().toDateString()).length+'</b><i></i>正确率 <b>'+accuracy(attempts)+'</b><i></i>已掌握 <b>'+rows.filter(q=>master[q.id]===2).length+'</b></div></section>'+
  '<div class="heading"><h2>章节练习</h2>'+btn('setup','自选组题'+ic('go'),'muted')+'</div>'+chapterList()
}
function setup(filter='all',chapter){
  form={filter,chapters:chapter?[chapter]:chapters(),sections:[],type:'all',random:false,shuffleOptions:getOptShuffle(),studyMode:false}
  go('setup')
}
function sections(){
  return [...new Set(rows.filter(q=>form.chapters.includes(q.chapter)&&q.section).map(q=>q.section))]
}
function filtered(){
  return pool(form.filter).filter(q=>form.chapters.includes(q.chapter)&&(!form.sections.length||form.sections.includes(q.section))&&(form.type==='all'||form.type===q.type))
}
function picker(){
  const choice=(a,t,on)=>btn(a,esc(t),on?'picked':'')
  const parts=sections()
  return head('自选练习')+'<div class="panel"><h2>练习范围</h2><div class="chips">'+Object.entries(filters).map(([k,v])=>choice('filter:'+k,v+' '+pool(k).length,k===form.filter)).join('')+'</div>'+
  '<div class="heading"><h2>章节 <small>可多选</small></h2>'+btn('allchapters',form.chapters.length===chapters().length?'清空':'全选','accent')+'</div><div class="chips">'+chapters().map((c,i)=>choice('toggle:'+i,c,form.chapters.includes(c))).join('')+'</div>'+
  (parts.length?'<h2>节 <small>不选则包含全部</small></h2><div class="chips">'+parts.map((v,i)=>choice('section:'+i,v,form.sections.includes(v))).join('')+'</div>':'')+
  '<h2>题型板块</h2><div class="chips">'+Object.entries({all:'全部',...labels}).map(([k,v])=>choice('type:'+k,v,k===form.type)).join('')+'</div>'+
  '<h2>出题顺序</h2><div class="chips">'+choice('order:0','顺序',!form.random)+choice('order:1','随机',form.random)+'</div>'+
  '<h2>选项顺序</h2><div class="chips">'+choice('optorder:0','原序',!form.shuffleOptions)+choice('optorder:1','乱序',form.shuffleOptions)+'</div>'+
  '<h2>练习模式</h2><div class="chips">'+choice('studymode:0','答题模式',!form.studyMode)+choice('studymode:1','学习模式（直接显示答案）',form.studyMode)+'</div></div>'+
  '<div class="bottom">'+btn('start','开始练习 · '+filtered().length+' 题','primary wide')+'</div>'
}
function current(){return index.get(active.ids[active.index])}
function answered(){
  const q=current(),aid=active.answerId||active.answers?.[q.id]
  return aid?attempts.find(a=>a.id===aid&&a.questionId===q.id):undefined
}
function quiz(){
  const q=current(),a=answered(),study=!!active.studyMode,sel=a?a.selected:selection,ans=a?.answer||q.answer
  const exp=q.explanation||a?.explanation||''
  const past=attempts.filter(x=>x.questionId===q.id).reverse()
  const origKeys=Object.keys(q.options),order=optionOrder(q,active)
  const fmt=keys=>q.type==='judge'?keys.map(k=>q.options[k]).join('、'):keys.slice().sort((x,y)=>order.indexOf(x)-order.indexOf(y)).map(k=>origKeys[order.indexOf(k)]||k).join('、')
  return '<header>'+btn('home',ic('back')+' 首页')+'<strong>'+(active.index+1)+' / '+active.ids.length+'</strong>'+btn('favorite',ic('star')+(fav[q.id]?'已收藏':'收藏'),fav[q.id]?'saved':'')+'</header>'+bar(active.index+(a||study?1:0),active.ids.length)+
  '<article><div class="meta-row"><small>'+esc(q.chapter)+' '+esc(q.section)+'　'+labels[q.type]+'题 · 原题 '+esc(q.source_no)+(active.shuffleOptions&&q.type!=='judge'?' · 选项乱序':'')+'</small>'+btn('togglestudy',study?'切到答题模式':'学习模式',study?'chip-on':'chip-btn')+'</div><h2>'+esc(q.stem)+'</h2>'+
  '<div class="answers">'+order.map((k,idx)=>{
    const v=q.options[k],badge=q.type==='judge'?k:(origKeys[idx]||k)
    const chosen=!study&&sel.includes(k),ok=study?q.answer.includes(k):(a&&ans.includes(k))
    return btn('option:'+k,'<b>'+esc(badge)+'</b><span>'+esc(v)+'</span>'+(ok?ic('yes'):chosen?ic(a?'no':'yes'):''),ok?'right':chosen?a?'incorrect':'picked':'')
  }).join('')+'</div>'+
  (study?'<section role="status" class="feedback good"><strong>学习模式 · 正确答案 '+esc(fmt(q.answer))+'</strong>'+(exp?'<p class="exp">'+esc(exp)+'</p>':'')+'</section>':
   a?'<section role="status" class="feedback '+(a.correct?'good':'bad')+'"><strong>'+(a.correct?'回答正确':'回答错误')+'</strong>　正确答案 '+esc(fmt(ans))+
   (!a.correct?'　你的答案 '+esc(fmt(sel)):'')+(exp?(a.correct?'<details class="exp-toggle"><summary>查看解析</summary><p class="exp">'+esc(exp)+'</p></details>':'<p class="exp">'+esc(exp)+'</p>'):'')+
   (JSON.stringify(ans)!==JSON.stringify(q.answer)?'<p>以上为提交时的答案。当前题库答案 '+esc(fmt(q.answer))+'</p>':'')+'</section>':'')+
   '<div class="heading"><h3>掌握度</h3><div class="chips">'+btn('rank:0','未掌握',master[q.id]!==2?'picked':'')+btn('rank:2','已掌握',master[q.id]===2?'picked':'')+'</div></div>'+
   (past.length?'<details '+(showHistory?'open':'')+'><summary>答题历史 · '+past.length+' 次</summary>'+past.map(x=>'<p>'+new Date(x.createdAt).toLocaleString()+'　'+esc(fmt(x.selected))+'　'+(x.correct?'正确':'错误')+'</p>').join('')+'</details>':'')+'</article>'+
   '<div class="bottom actions">'+btn('prev',ic('back')+' 上一题','secondary',active.index===0)+btn(a||study?'next':'submit',a||study?(active.index+1===active.ids.length?'完成练习':'下一题'):'提交答案','primary')+'</div>'
}
function settings(){
  const optOn=getOptShuffle(),autoOn=getAutoNext(),autoMultiOn=getAutoNextMulti(),target=getMasteryTarget()
  return head('设置')+guideLink+'<section class="panel"><h2>答题偏好</h2><p>选项乱序仅打乱单选题和多选题的选项显示顺序，不影响判断题，答题记录仍按原选项核对。</p><div class="chips">'+btn('optpref:0','选项原序',!optOn?'picked':'')+btn('optpref:1','选项乱序',optOn?'picked':'')+'</div><p>选择后自动提交跳转仅对单选题和判断题生效：点选选项后自动提交，答对自动进入下一题，答错则停留查看正确答案；多选题仍需手动点击「提交答案」。</p><div class="chips">'+btn('autopref:0','手动点击提交',!autoOn?'picked':'')+btn('autopref:1','选择后自动提交跳转',autoOn?'picked':'')+'</div><p>多选题提交答对后自动跳转：多选题点击「提交答案」且全部选对时自动进入下一题，答错则停留查看正确答案。</p><div class="chips">'+btn('autoprefmulti:0','关闭',!autoMultiOn?'picked':'')+btn('autoprefmulti:1','开启',autoMultiOn?'picked':'')+'</div><p>掌握判定：连续答对达标后自动标为「已掌握」，答错自动退回「未掌握」；仍可随时在答题页手动调整。</p><div class="chips">'+[[1,'做对 1 次'],[2,'做对 2 次'],[3,'做对 3 次'],[0,'仅手动']].map(([v,t])=>btn('mastertarget:'+v,t,target===v?'picked':'')).join('')+'</div></section><section class="panel"><h2>GitHub Gist 同步</h2><p id="details"></p><p>答题记录始终保存在本机。开启后，进度将上传至 Secret Gist。持有链接的人也能查看，请勿分享。</p>'+
  '<label>GitHub Token<input type="password" id="token" autocomplete="off" placeholder="'+(cfg.token?'已保存，输入新 Token 可更换':'输入具备 gist 权限的 Token')+'"></label>'+
  '<label>Gist ID<input id="gist" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="留空将新建 Secret Gist" value="'+esc(cfg.gist)+'"></label>'+
  '<div class="chips">'+btn('test','测试连接')+btn('connect',cfg.token?'保存并同步':'开启同步','primary')+'</div>'+
  (cfg.token?'<div class="chips">'+btn('now','立即同步')+btn('disconnect','断开同步','accent')+'</div>':'')+
  '<p>Token 仅保存在此浏览器的 IndexedDB 中。断开同步会移除凭据，保留答题记录。换设备时填写同一个 Gist ID。</p></section><section class="panel"><h2>本地题库</h2><p>应用 v'+APP_VERSION+' · 题库 v'+cfg.bankVersion+' · '+rows.length+' 道可用题目 · <span id="offline">'+(navigator.serviceWorker?.controller?'离线缓存已就绪':'等待离线缓存')+'</span></p><div class="chips">'+btn('check','检查题库更新'+ic('go'),'accent')+btn('showlog','查看更新说明')+'</div></section>'
}
function changelogModal(){
  return '<div class="modal-mask"><section class="modal" role="dialog" aria-modal="true" aria-label="更新说明"><h2>版本更新 · v'+APP_VERSION+'</h2><ul>'+CHANGELOG.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>'+btn('dismisslog','知道了','primary wide')+'</section></div>'
}
function render(){
  const body=page==='home'?home():page==='setup'?picker():page==='quiz'?quiz():page==='settings'?settings():page==='stats'?head('学习统计')+stats()+'<p>已做按题目去重。今日答题按本机日期统计提交次数，正确率按全部提交计算。</p>'+chapterList():head('练习完成')+'<div class="panel"><h1>本轮已完成</h1><p>'+esc(active.title)+' · '+active.ids.length+' 题</p><div class="chips">'+btn('reopen',ic('back')+' 返回上一题','secondary')+btn('home','返回首页','primary')+'</div></div>'
  app.innerHTML=body+(showChangelog&&(page==='home'||page==='settings')?changelogModal():'')
  status()
}
function go(to){clearAutoNext();page=to;render();window.scrollTo(0,0)}
async function position(v){
  clearAutoNext()
  await commit({settings:{id:'session',value:v}})
  if(v){active=v;selection=[];showHistory=false;go('quiz')}
  else go('finish')
}
async function start(rs,random,title,shuffleOptions=getOptShuffle(),studyMode=false){
  if(!rs.length)return toast('当前范围暂无题目')
  const ids=rs.map(q=>q.id)
  if(random)for(let i=ids.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]]
  }
  const on=!!shuffleOptions,study=!!studyMode
  const optionSeed=on?(Math.floor(Math.random()*0x7fffffff)+1):0
  let label=on&&!title.includes('选项乱序')?title+' · 选项乱序':title
  if(study&&!label.includes('学习模式'))label+=' · 学习模式'
  await position({ids,title:label,index:0,random,shuffleOptions:on,optionSeed,studyMode:study,answers:{},mode:form?{...form}:null,answerId:null})
}
async function submitAnswer(q,fromOption=false){
  if(!selection.length)return toast('请先选择答案')
  const selected=selection.slice().sort()
  const record={id:uuid(),questionId:q.id,selected,correct:JSON.stringify(selected)===JSON.stringify([...q.answer].sort()),createdAt:new Date().toISOString(),answer:q.answer,explanation:''}
  const next={...active,answerId:record.id,answers:{...(active.answers||{}),[q.id]:record.id}}
  const changes={attempts:record,settings:{id:'session',value:next}}
  const target=getMasteryTarget()
  if(target>0){
    if(record.correct&&master[q.id]!==2){
      const resetAt=masterMeta[q.id]?.value===0?(masterMeta[q.id].updatedAt||''):''
      const recent=attempts.filter(x=>x.questionId===q.id&&(!resetAt||x.createdAt>resetAt))
      let streak=1
      for(let i=recent.length-1;i>=0&&recent[i].correct;i--)streak++
      if(streak>=target)changes.mastery={id:q.id,questionId:q.id,value:2}
    }else if(!record.correct&&master[q.id]===2){
      changes.mastery={id:q.id,questionId:q.id,value:0}
    }
  }
  await commit(changes)
  active=next
  render()
  document.querySelector('.feedback').scrollIntoView({block:'nearest'})
  const shouldAutoJump=record.correct&&((fromOption&&getAutoNext()&&q.type!=='multiple')||(q.type==='multiple'&&getAutoNextMulti()))
  if(shouldAutoJump){
    const expectedIndex=active.index,expectedId=q.id
    clearAutoNext()
    autoNextTimer=setTimeout(async()=>{
      autoNextTimer=null
      if(page!=='quiz'||!active||active.index!==expectedIndex||current()?.id!==expectedId||loading)return
      loading=true;app.setAttribute('aria-busy','true')
      try{
        if(active.index+1===active.ids.length)await position(null)
        else{
          const nextIdx=active.index+1,nextId=active.ids[nextIdx]
          await position({...active,index:nextIdx,answerId:active.answers?.[nextId]||null})
        }
      }catch(e){toast(e.message||'操作失败，请重试')}
      finally{loading=false;app.removeAttribute('aria-busy')}
    },380)
  }
}
function toggle(arr,x){return arr.includes(x)?arr.filter(y=>y!==x):[...arr,x]}
async function act(action){
  const [a,k]=action.split(':'),q=page==='quiz'?current():null
  if(['home','stats','settings','resume','random','wrong','fav','setup','chapter','start','prev','next','reopen'].includes(a))clearAutoNext()
  if(a==='home'||a==='stats'||a==='settings'){
    if(bankPending){await refresh(true);bankPending=false}
    return go(a)
  }
  if(a==='resume'){
    if(session){active=session;form=session.mode;selection=[];showHistory=false;return go('quiz')}
    form=null;return start(rows,false,'全部题目 · 顺序',getOptShuffle())
  }
  if(a==='random'){form=null;return start(rows,true,'全部题目 · 随机',getOptShuffle())}
  if(a==='wrong')return setup(pool('wrong').length?'wrong':'ever')
  if(a==='fav')return setup('fav')
  if(a==='setup')return setup()
  if(a==='chapter')return setup('all',chapters()[k])
  if(a==='filter'||a==='type')form[a]=k
  if(a==='toggle'){form.chapters=toggle(form.chapters,chapters()[k]);form.sections=[]}
  if(a==='allchapters'){form.chapters=form.chapters.length===chapters().length?[]:chapters();form.sections=[]}
  if(a==='section')form.sections=toggle(form.sections,sections()[k])
  if(a==='order')form.random=!!+k
  if(a==='optorder'){form.shuffleOptions=!!+k;setOptShuffle(form.shuffleOptions)}
  if(a==='studymode')form.studyMode=!!+k
  if(a==='optpref')setOptShuffle(!!+k)
  if(a==='autopref')setAutoNext(!!+k)
  if(a==='autoprefmulti')setAutoNextMulti(!!+k)
  if(a==='mastertarget')setMasteryTarget(+k)
  if(a==='dismisslog'){markSeenVersion();showChangelog=false}
  if(a==='showlog'){showChangelog=true}
  if(a==='start')return start(filtered(),form.random,(form.chapters.length===1?form.chapters[0]+' · ':'')+filters[form.filter]+(form.random?' · 随机':' · 顺序'),form.shuffleOptions,form.studyMode)
  if(a==='togglestudy'&&active){
    const next={...active,studyMode:!active.studyMode}
    await commit({settings:{id:'session',value:next}})
    active=next;selection=[]
    render();return
  }
  if(a==='option'){
    if(answered()||active.studyMode)return
    selection=q.type==='multiple'?toggle(selection,k):[k]
    if(q.type!=='multiple'&&getAutoNext())return submitAnswer(q,true)
  }
  if(a==='favorite')await commit({favorites:{id:q.id,questionId:q.id,value:!fav[q.id]}})
  if(a==='rank')await commit({mastery:{id:q.id,questionId:q.id,value:+k}})
  if(a==='submit'&&!answered()&&!active.studyMode)return submitAnswer(q,false)
  if(a==='prev'&&active&&active.index>0){
    const prevIdx=active.index-1,prevId=active.ids[prevIdx]
    return position({...active,index:prevIdx,answerId:active.answers?.[prevId]||null})
  }
  if(a==='reopen'&&active&&active.ids.length){
    const lastIdx=active.ids.length-1,lastId=active.ids[lastIdx]
    return position({...active,index:lastIdx,answerId:active.answers?.[lastId]||null})
  }
  if(a==='next'&&(answered()||active.studyMode)){
    if(active.index+1===active.ids.length)return position(null)
    const nextIdx=active.index+1,nextId=active.ids[nextIdx]
    return position({...active,index:nextIdx,answerId:active.answers?.[nextId]||null})
  }
  if(a==='check'){await updateBank();await refresh(true);toast('当前题库 v'+cfg.bankVersion)}
  if(a==='test'||a==='connect'){
    const token=document.querySelector('#token').value.trim()||cfg.token,id=document.querySelector('#gist').value.trim()
    if(!token)return toast('请输入 Token')
    if(!navigator.onLine)throw Error('离线，请联网后再试')
    if(a==='test'){
      await cloud.test(token,id);return toast('连接成功，写入权限以同步结果为准')
    }
    await cloud.connect(token,id);await refresh();toast('已保存同步配置')
  }
  if(a==='now'){cloud.schedule(0);return}
  if(a==='disconnect'){await cloud.disconnect();await refresh();toast('已断开同步')}
  render()
}
app.addEventListener('click',async e=>{
  const button=e.target.closest('button')
  if(!button||loading)return
  loading=true;app.setAttribute('aria-busy','true')
  showHistory=!!document.querySelector('details[open]')
  try{await act(button.dataset.act)}catch(e){toast(e.message||'操作失败，请重试')}finally{loading=false;app.removeAttribute('aria-busy')}
})
window.addEventListener('syncstatus',async()=>{cfg=meta((await read(['syncMeta'])).syncMeta);status()})
window.addEventListener('pulled',async()=>{await refresh();if(['home','stats'].includes(page))render();else status()})
async function boot(){
  if('serviceWorker'in navigator){
    const hadController=!!navigator.serviceWorker.controller
    let refreshing=false
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(!hadController||refreshing)return
      refreshing=true;location.reload()
    })
    navigator.serviceWorker.register('./sw.js').then(reg=>reg.update().catch(()=>{})).catch(()=>toast('离线缓存未启用'))
    navigator.serviceWorker.ready.then(()=>{
      const el=document.querySelector('#offline')
      if(el)el.textContent='离线缓存已就绪'
    })
  }
  await openDB()
  await refresh()
  if(cfg.bankVersion)render()
  try{await updateBank()}catch(e){if(!cfg.bankVersion)throw e;toast('使用本机题库')}
  if(page!=='quiz')await refresh(true)
  else bankPending=true
  if(page==='home'||page==='stats')render()
  cloud.schedule(0)
}
boot().catch(e=>{app.textContent='打开失败，请联网刷新并允许本地存储。'+e.message})
