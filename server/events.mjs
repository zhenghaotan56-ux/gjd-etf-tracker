import { mergeEvents, hosts } from '../src/events.js'

const gov='https://www.gov.cn'
const csrc='https://www.csrc.gov.cn'
const huijin='https://www.huijin-inv.cn'
const candidate=/汇金|平准基金|资本市场|稳市|国务院常务会议|金融工作|政治局召开会议|中央经济工作会议|证监会党委|答记者问|指数基金|股票市场|证券基金保险公司互换便利/
const topic=/平准基金|资本市场稳市|稳市机制|国家队.{0,16}稳市|中央汇金.{0,36}(?:增持|买入|稳市|指数基金|ETF)|(?:增持|买入).{0,20}(?:交易型开放式|ETF|指数基金)|证券基金保险公司互换便利/i
const plain = s=>s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
  .replace(/<[^>]+>/g,'').replace(/&nbsp;|\s+/g,' ').replace(/&amp;/g,'&').trim()
const nowCN=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ')
const recent = date=>date>'2026-11-27' && date<=nowCN().slice(0,10)

async function read(url) {
  const response = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8500)})
  if(!response.ok) throw Error('Source unavailable')
  return response.text()
}

export function huijinList(html, index) {
  if(!html.includes('infor-list-con')) throw Error('Missing Huijin announcements')
  const events=[]
  for(const block of html.split(/class="infor-list-item[^"]*"/).slice(1)){
    const month=block.match(/class="year">(\d{4})\.(\d{2})</)
    const day=block.match(/class="day">(\d{1,2})</)?.[1]
    const title=plain(block.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'')
    const text=plain(block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1]||'')
    if(!month || !day || !title || !topic.test('中央汇金'+title+' '+text)) continue
    const date=month[1]+'-'+month[2]+'-'+day.padStart(2,'0')
    const link=block.match(/href=["'](\/huijin-inv\/[\w/.-]+\.shtml)["']/)?.[1]
    if(recent(date)) events.push({date,title,url:link?huijin+link:index,summary:'中央汇金资讯中心发布，具体行动及适用范围以公告原文为准。'})
  }
  return events
}

async function announcements() {
  const page=await read(huijin+'/huijin-inv/Corporate_History/index.shtml')
  const path=page.match(/["'](\/huijin-inv\/\w+\/Information_Center\.shtml)["']/)?.[1]
  if(!path) throw Error('Missing year index')
  const index=huijin+path
  return {events:huijinList(await read(index),index),complete:true}
}

export function articles(origin, body) {
  if(origin===gov){
    const rows=JSON.parse(body)
    if(!Array.isArray(rows)||!rows.some(r=>r.DOCRELPUBTIME)) throw Error('Missing government releases')
    return rows.filter(r=>recent(r.DOCRELPUBTIME)&&!(/视频|评论员|观察丨|新华时评|述评|解读|综述|图解|时政微/.test(r.TITLE))&&candidate.test(r.TITLE)
        && /^https:\/\/www\.gov\.cn\/yaowen\/liebiao\/\d{6}\/content_\d+\.htm$/.test(r.URL))
      .map(r=>({date:r.DOCRELPUBTIME,title:plain(r.TITLE),url:r.URL}))
  }
  const links=[...body.matchAll(/<a[^>]+href=["'](\/csrc\/c100028\/c\d+\/content\.shtml)["'][^>]*>([\s\S]*?)<\/a>/gi)]
  if(!links.length) throw Error('Missing CSRC releases')
  const map=new Map()
  for(const [,path,text] of links){
    const title=plain(text)
    if(title) map.set(path,{title,url:csrc+path})
  }
  return Array.from(map.values())
}

export function matchArticle(item,html) {
  const date=item.date||html.match(/name=["']PubDate["']\s+content=["'](\d{4}-\d\d-\d\d)/i)?.[1]
  if(!date || !/<p\b/i.test(html)) throw Error('Unreadable article')
  if(!recent(date)) return
  const paragraphs=Array.from(html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi),m=>plain(m[1]))
  const lines=paragraphs.flatMap(p=>p.split(/[。！？]/)).filter(s=>topic.test(s))
  const line=lines.find(s=>/平准基金|汇金/.test(s))||lines[0]
  if(!line && !topic.test(item.title))return
  const summary=/平准基金|汇金/.test(line||item.title) ? '原文涉及中央汇金或平准基金机制，请点击原文核对相关表述。'
    : /互换便利/.test(line||item.title)?'原文涉及证券、基金、保险公司互换便利。':'原文涉及稳市机制或指数基金，请点击原文核对相关表述。'
  return {...item,date,summary}
}

const checked=new Map()
async function releasesFrom(origin) {
  const list=articles(origin,await read(origin===gov ? gov+'/yaowen/liebiao/YAOWENLIEBIAO.json' : csrc+'/'))
  const selected=list.slice(0,10)
  const events=[]
  let complete=true
  for(let i=0;i<selected.length;i+=5) {
    const batch=selected.slice(i,i+5)
    await Promise.all(batch.map(async item=>{
      try {
        const previous=checked.get(item.url)
        const fresh=previous && Date.now()-previous.at<3600000
        const row=fresh?previous.row:matchArticle(item,await read(item.url))
        if(!fresh) checked.set(item.url,{row,at:Date.now()})
        if(row)events.push(row)
      } catch {complete=false}
    }))
  }
  if(checked.size>250)checked.clear()
  return {events,complete}
}

let cached, pending
export async function collectEvents() {
  const sources=[huijin,gov,csrc]
  const results=await Promise.allSettled([announcements(),releasesFrom(gov),releasesFrom(csrc)])
  const failed=[], events=[]
  results.forEach((r,i)=>{
    if(r.status==='fulfilled')events.push(...r.value.events)
    if(!r.value?.complete)failed.push(hosts[new URL(sources[i]).hostname])
  })
  return {events:mergeEvents(events,cached?.events),failed,checkedAt:nowCN()}
}

export async function handleEvents(req,res){
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  if(req.method!=='GET'){res.setHeader('Allow','GET');res.writeHead(405).end();return}
  const ttl=cached?.failed.length?60000:300000
  if(!cached || Date.now()-cached.at>=ttl) {
    pending??=collectEvents().then(data=>cached={...data,at:Date.now()}).finally(()=>{pending=null})
    await pending
  }
  const {events,checkedAt,failed}=cached
  const remaining=Math.max(0,Math.floor(((failed.length?60000:300000)-(Date.now()-cached.at))/1000))
  res.setHeader('Vercel-CDN-Cache-Control','public, max-age='+remaining)
  res.end(JSON.stringify({events,checkedAt,failed}))
}
