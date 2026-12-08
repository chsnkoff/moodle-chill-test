import type {Question} from './moodle.ts'

// Never export arbitrary text, CSS classes, form values or site identifiers.
export function token(text: string, controls: HTMLElement[]) {
  const s = text.trim().replace(/\s+/g,' ')
  if (!s) return ''
  if (/^(рекомендации|статистика|нет данных|нет ответов|нет рекомендаций|true|false|recommendations|statistics)$/i.test(s)) return s.toLowerCase()
  if (/^(100|\d{1,2})([.,]\d{1,2})?\s*%$/.test(s)) return s.replace(/\s/g,'')
  const matches:string[] = []
  controls.forEach((c,i)=>{
    if (c.localName==='select') {
      Array.from((c as HTMLSelectElement).options).forEach((o,j)=>{
        if(j && o.text.trim()===s) matches.push((i+1)+'.'+j)
      })
    } else if(c.parentElement?.querySelector('.flex-fill')?.textContent?.trim()===s) matches.push(String(i+1))
  })
  return matches.length ? 'option:'+matches.join(',') : '[text]'
}
function tag(el:Element) {
  return /^(div|span|button|a|ul|li|p|label|svg|path|i|img|section|body|html|iframe|canvas|strong|b|small|table|tr|td)$/.test(el.localName) ? el.localName : 'other'
}
function path(el:Element) {
  const result:string[]=[]
  for(let n:Element|null=el;n && result.length<7;n=n.parentElement) {
    result.unshift(tag(n)+':'+(n.parentElement ? Array.from(n.parentElement.children).indexOf(n)+1 : 1))
  }
  return result.join('/')
}
export function shadow(el:Element) {
  try {return el.shadowRoot ?? globalThis.chrome?.dom?.openOrClosedShadowRoot(el) ?? null}
  catch {return null}
}

export function recorder(doc:Document, questions:Question[]) {
  const controls=questions.flatMap(q=>q.controls)
  const roots=new Map<ShadowRoot,number>()
  const records = new Map<string,{root:number,near:number,tree:string[]}>()
  let near=0, active=true, clipped=false
  const stopAt=Date.now()+60000
  function move(e:PointerEvent){
    let best=36, candidate=0
    controls.forEach((c,i)=>{
      const r=c.getBoundingClientRect()
      const d=Math.abs((r.top+r.bottom)/2-e.clientY)
      if(d<best){best=d;candidate=i+1}
    })
    if(candidate) near=candidate
  }
  function capture(container:Element|ShadowRoot,root:number) {
    const tree:string[]=[]
    const nodes=container.querySelectorAll('*')
    for(const node of nodes) {
      if(tree.length>=100){clipped=true;break}
      if(node.matches('style,script,noscript,link,meta,option,input,textarea'))continue
      const words=[...node.childNodes].filter(n=>n.nodeType===3).map(n=>token(n.textContent||'',controls)).filter(Boolean)
      if(!words.length && !node.matches('svg,button,img,iframe,canvas'))continue
      const visible=node.getClientRects().length?'shown':'hidden'
      tree.push([path(node),visible,...words.slice(0,5)].join(' '))
    }
    if(!tree.length)return
    const row={root,near,tree}
    if(records.size<80) records.set(JSON.stringify(row),row)
    else clipped=true
  }
  function discover(node:Element) {
    const root=shadow(node)
    if(!root || roots.has(root))return
    const id=roots.size+1
    roots.set(root,id)
    observe(root)
    root.querySelectorAll('*').forEach(discover)
    capture(root,id)
  }
  // Inspect only menu-like fragments in the regular DOM. Moodle questions
  // themselves may contain percentages unrelated to SyncShare.
  function menu(node:Element) {
    if(node.closest('script,style,select,textarea'))return
    if(!/^(рекомендации|статистика|recommendations|statistics|true|false|нет рекомендаций|нет данных)$/i.test(node.textContent?.trim()||''))return
    let box=node
    for(let i=0;i<5 && box.parentElement && box.parentElement!==doc.body;i++){
      if(box.parentElement.childElementCount>24 || (box.parentElement.textContent?.length||0)>1000)break
      box=box.parentElement
    }
    capture(box,0)
  }
  const observer=new MutationObserver(changes=>{
    for(const m of changes){
      for(const node of m.addedNodes)if(node instanceof Element){
        discover(node)
        node.querySelectorAll('*').forEach(discover)
        if(node.getRootNode()===doc){menu(node);node.querySelectorAll('*').forEach(menu)}
      }
      const target=m.target instanceof Element?m.target:m.target.parentElement
      if(target?.getRootNode()===doc) {
        menu(target)
        if((target.textContent?.length||0)<1000) target.parentElement?.querySelectorAll('span,div,li,button').forEach(menu)
      }
    }
    scanRoots()
  })
  function observe(root:Node) {
    observer.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden','aria-expanded']})
  }
  function scanRoots(){
    for(const [root,id] of roots)if(root.host.isConnected)capture(root,id)
  }
  function scan(){
    doc.querySelectorAll('*').forEach(discover)
    doc.querySelectorAll('span,div,li,button').forEach(menu)
    scanRoots()
  }
  function stop(){
    active=false
    observer.disconnect()
    clearInterval(timer)
    clearTimeout(limit)
    doc.removeEventListener('pointermove',move,true)
  }
  doc.addEventListener('pointermove',move,true)
  observe(doc.body)
  scan()
  const timer=setInterval(scan,1000)
  const limit=setTimeout(stop,60000)
  return {stop,report:()=>({
    version:1,active,seconds:active?Math.max(0,Math.ceil((stopAt-Date.now())/1000)):0,
    questions:questions.map(({type,label,controls})=>({type,label,count:controls.length})),
    shadowAPI:!!globalThis.chrome?.dom?.openOrClosedShadowRoot,
    roots:[...roots].map(([r,id])=>({id,mode:r.mode,host:path(r.host)})),
    clipped,samples:[...records.values()]
  })}
}
export type Report=ReturnType<ReturnType<typeof recorder>['report']>
