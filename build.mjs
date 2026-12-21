import {build} from 'vite'
await build({build:{target:'chrome120'}})
await build({publicDir:false,build:{target:'chrome120',emptyOutDir:false,
  lib:{entry:'src/content.ts',name:'ChillTest',formats:['iife'],fileName:()=> 'content.js'}}})
