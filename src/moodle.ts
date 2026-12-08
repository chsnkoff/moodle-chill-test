export const origin = 'https://online.mospolytech.ru'
export function grades(doc: Document) {
  const found = new Map<string,{id:string,title:string,grade:string,graded:boolean}>()
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a.gradeitemheader[href]')) {
    const url = new URL(link.getAttribute('href')!, origin)
    if (url.origin !== origin || !/^\/mod\/quiz\/(grade|view)\.php$/.test(url.pathname)) continue
    const id = url.searchParams.get('id')
    if (!id || !/^\d+$/.test(id) || found.has(id)) continue
    const grade = link.closest('tr')?.querySelector('.column-grade')?.textContent?.trim() || ''
    const title = link.textContent?.replace(/\s+/g,' ').trim() || 'Тест ' + id
    found.set(id,{id,title,grade,graded:!!grade && !/^[-–—]$/.test(grade)})
  }
  return [...found.values()]
}

export function inspectQuestion(el: Element) {
  const selectors = [
    ['ddmatch','Перетаскивание','select'],
    ['match','Сопоставление','select'],
    ['shortanswer','Короткий ответ','input[type=text]'],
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
