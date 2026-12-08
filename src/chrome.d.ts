interface ChromeEvent<F> {
  addListener(fn:F):void
  removeListener(fn:F):void
}
declare var chrome:{
  dom?:{openOrClosedShadowRoot(el:Element):ShadowRoot|null}
  runtime:{
    onMessage:ChromeEvent<(msg:unknown,sender:{id?:string},reply:(data:unknown)=>void)=>void>,id:string
    getManifest():{permissions?:string[]}
    sendMessage<T=string>(msg:unknown):Promise<T>
  }
  tabs:{
    query(query:{active:boolean,currentWindow:boolean}):Promise<{id?:number}[]>
    sendMessage(id:number,msg:unknown):Promise<import('./content').Page>
    onActivated:ChromeEvent<()=>void>
    onUpdated:ChromeEvent<(id:number,info:{status?:string})=>void>
  }
  storage:{
    local:{get(key:string):Promise<Record<string,unknown>>,set(values:Record<string,unknown>):Promise<void>}
    session:{get(key:string):Promise<Record<string,unknown>>}
    onChanged:ChromeEvent<(changes:Record<string,{newValue?:unknown}>,area:string)=>void>
  }
}
