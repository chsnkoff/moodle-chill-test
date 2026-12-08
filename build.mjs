import {build} from 'vite'
import {cp,copyFile,readFile,writeFile} from 'node:fs/promises'
await build({build:{target:'chrome120'}})
await build({publicDir:false,build:{target:'chrome120',emptyOutDir:false,
  lib:{entry:'src/content.ts',name:'ChillTest',formats:['iife'],fileName:()=> 'content.js'}}})
await cp('dist','dist-hover',{recursive:true})
const manifest=JSON.parse(await readFile('dist/manifest.json','utf8'))
manifest.name='Chill Test · Hover'
manifest.permissions.push('debugger')
manifest.background.service_worker='hover-worker.js'
await copyFile('src/hover-worker.js','dist-hover/hover-worker.js')
await writeFile('dist-hover/manifest.json',JSON.stringify(manifest,null,2))
