import {readdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'

export function documents(name, directory=process.env.CHILL_FIXTURES){
  const file=name+'.har'
  const files=readdirSync(directory)
  const matches=files.includes(file)?[file]:files.filter(f=>f.endsWith('-'+file))
  if(matches.length!==1)throw Error(`Expected one HAR for ${file}, found ${matches.length}`)
  const har=JSON.parse(readFileSync(join(directory,matches[0]),'utf8'))
  return har.log.entries.filter(e=>e._resourceType==='document')
}
