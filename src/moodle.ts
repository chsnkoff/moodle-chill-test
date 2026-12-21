export function quizBase(page: URL) {
  if (page.protocol !== 'https:' || page.username || page.password) return
  if (page.pathname.endsWith('/grade/report/user/index.php'))
    return new URL('../../../mod/quiz/', page).href
  if (/\/mod\/quiz\/(view|attempt|summary|review)\.php$/.test(page.pathname))
    return new URL('.', page).href
}
export function grades(doc: Document) {
  const base = quizBase(new URL(doc.URL))
  if (!base) return []
  const found = new Map<string,{id:string,title:string,grade:string,graded:boolean}>()
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a.gradeitemheader[href], table.user-grade tr th a[href], .column-itemname a[href]')) {
    let url: URL
    try { url = new URL(link.href) } catch { continue }
    const path = url.origin + url.pathname
    if (url.username || url.password || (path !== base+'grade.php' && path !== base+'view.php')) continue
    const id = url.searchParams.get('id')
    if (!id || !/^\d+$/.test(id) || found.has(id)) continue
    const grade = link.closest('tr')?.querySelector('.column-grade')?.textContent?.trim() || ''
    const title = link.textContent?.replace(/\s+/g,' ').trim() || 'Тест ' + id
    found.set(id,{id,title,grade,graded:!!grade && !/^[-–—]$/.test(grade)})
  }
  return [...found.values()]
}

export function inspectQuestion(el: Element) {
  if(el.classList.contains('shortanswer')){
    const controls=[...el.querySelectorAll<HTMLInputElement>('input[type=text],input:not([type])')]
      .filter(c=>c.closest('.que')===el&&!c.closest('.feedback,.outcome,.info')&&
        (c.closest('.ablock,.answer,.formulation')||c.name.endsWith('_answer')))
    return {type:'shortanswer',label:'Короткий ответ',controls,supported:controls.length===1}
  }
  for(const [type,label] of [['numerical','Числовой ответ'],['gapselect','Пропуски со списками'],['multianswer','Вложенные ответы'],['gapfill','Заполнение пропусков']]){
    if(!el.classList.contains(type))continue
    const controls=[...el.querySelectorAll<HTMLElement>('input,select,textarea')]
      .filter(c=>c.closest('.qtext,.ablock,.formulation')&&!c.matches('[type=hidden],[type=submit],[type=button]'))
    const supported=controls.length>0&&controls.every(c=>c.matches('select:not([multiple]),input[type=text],input[type=number],input:not([type])'))&&
      (type!=='numerical'||controls.length===1&&controls[0].localName==='input')&&
      (type!=='gapselect'||controls.every(c=>c.localName==='select'))
    return {type,label,controls,supported}
  }
  const selectors = [
    ['ddmatch','Перетаскивание','select'],
    ['match','Сопоставление','select'],
    ['truefalse','Верно / неверно','input[type=radio]'],
    ['multichoice','Несколько вариантов','input[type=checkbox]'],
    ['multichoice','Один вариант','input[type=radio]']
  ]
  for (const [type,label,selector] of selectors) {
    if (!el.classList.contains(type)) continue
    const controls = [...el.querySelectorAll<HTMLElement>('.ablock '+selector)]
      .filter(c=>!c.closest('.qtype_multichoice_clearchoice') && !c.matches('input[type=radio][value="-1"]'))
    if (controls.length) return {type,label,controls,supported:type!=='ddmatch'}
  }
  return {type:'unknown',label:'Неизвестный тип',controls:[] as HTMLElement[],supported:false}
}
export function questions(doc: Document) {
  return [...doc.querySelectorAll('.que')].map(inspectQuestion)
}
export type Quiz = ReturnType<typeof grades>[number]
export type Question = ReturnType<typeof inspectQuestion>
