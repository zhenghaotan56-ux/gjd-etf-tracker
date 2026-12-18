import { readFileSync } from 'node:fs'
import { loadQuotes, parseQuotes as parse } from '../src/feed.js'

const snapshot = JSON.parse(readFileSync(new URL('../src/snapshot.json', import.meta.url)))
export const parseQuotes = (text, symbols = snapshot.items.map(x=>x.tcode)) => parse(text,symbols)

function update(){
  return loadQuotes(snapshot)
}

let cache, pending
export function marketApi(server) {
  server.middlewares.use('/api/quotes', handleQuotes)
}

export async function handleQuotes(req,res) {
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  if(req.method!=='GET') {
    res.setHeader('Allow','GET')
    res.writeHead(405).end()
    return
  }
  try {
    if(!cache || Date.now()-cache.at>=60000) {
      pending ??= update().then(data=>cache={data,at:Date.now()}).finally(()=>{pending=null})
      await pending
    }
    res.setHeader('Vercel-CDN-Cache-Control','public, max-age='+Math.max(0,Math.floor((60000-Date.now()+cache.at)/1000)))
    res.end(JSON.stringify(cache.data))
  } catch (error) {
    console.warn('Refresh failed:',error.message, error.cause?.code || '')
    res.writeHead(503).end(JSON.stringify({error:'行情数据不完整或暂时不可用'}))
  }
}
