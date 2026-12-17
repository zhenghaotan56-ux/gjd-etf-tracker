import { readFileSync } from 'node:fs'

const snapshot = JSON.parse(readFileSync(new URL('../src/snapshot.json', import.meta.url)))
const codes = snapshot.items.map(item => item.tcode)
const validTime = /^\d{14}$/
const dayOf = ts => ts.slice(0,4)+'-'+ts.slice(4,6)+'-'+ts.slice(6,8)
const timeOf = ts => ts.slice(8,10)+':'+ts.slice(10,12)

async function read(url, encoding = 'utf8') {
  const res = await fetch(url, {signal: AbortSignal.timeout(8000), redirect: 'error'})
  if (!res.ok) throw Error('Market feed unavailable')
  return new TextDecoder(encoding).decode(await res.arrayBuffer())
}

export function parseQuotes(text, symbols = codes) {
  const rows = new Map()
  for (const match of text.matchAll(/v_((?:sh|sz)\d{6})="([^"]+)"/g)) {
    const f = match[2].split('~')
    const ts = f[30]
    if (!validTime.test(ts) || f[2] !== match[1].slice(2) || !f[3] || !f[37] || !f[32]) continue
    const price = +f[3], amount = +f[37]/10000, pct = +f[32]
    if (![price, amount, pct].every(Number.isFinite) || price <= 0 || amount < 0) continue
    const outer = Number.parseFloat(f[7]), inner = Number.parseFloat(f[8])
    // 行情单位为手、万元。成交额按外盘和内盘的成交量占比分配。
    const net = outer >= 0 && inner >= 0 && outer+inner > 0 ? amount*(outer-inner)/(outer+inner) : null
    rows.set(match[1], {ts, price, pct, amount_yi:amount, net_yi:net, mktcap_yi:+f[45] || null})
  }
  const list = symbols.map(code => rows.get(code))
  if (list.some(q => !q) || new Set(list.map(q => dayOf(q.ts))).size !== 1) throw Error('Incomplete market snapshot')
  return list
}

async function dayHistory(code,date) {
  const secid = (code.startsWith('sh') ? '1.' : '0.') + code.slice(2)
  const raw = await read('https://push2his.eastmoney.com/api/qt/stock/kline/get?fields1=f1,f2&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=0&end=20500101&lmt=22&secid='+secid)
  const data = JSON.parse(raw).data
  if (data.code !== code.slice(2)) throw Error('Wrong instrument')
  const history = data.klines.map(line=>line.split(',')).filter(row=>row[0]<date)
    .slice(-20).map(row=>[row[0],+row[6]/1e8])
  if (history.length!==20 || history.some(([d,a])=>!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(a)||a<0)) throw Error('Missing comparison days')
  return history
}

async function curve(code, date, time) {
  const text = await read('https://web.ifzq.gtimg.cn/appstock/app/minute/query?code='+code)
  const series = JSON.parse(text).data[code].data
  if (dayOf(series.date) !== date) return []
  const values = series.data.map(line => line.split(' '))
    .map(([hm,,,amount])=>[hm.slice(0,2)+':'+hm.slice(2),+amount])
    .filter(([t,a])=>/^\d\d:\d[05]$/.test(t) && t>'09:30' && t<=time && a>0 && Number.isFinite(a))
  return values.map(([t,a])=>[t,a/values.at(-1)[1]])
}

async function update() {
  const rows = parseQuotes(await read('https://qt.gtimg.cn/q='+codes.join(','),'gbk'))
  const ts = rows.map(q=>q.ts).sort()[0]
  const date = dayOf(ts), time = timeOf(ts)
  if (date < snapshot.trade_date || (date===snapshot.trade_date && time<snapshot.align_hhmm) || time<'09:30') {
    throw Error('Market data predates snapshot')
  }
  const rollover = date > snapshot.trade_date
  let next = 0
  async function worker() {
    while(next < codes.length) {
      const i=next++, code=codes[i]
      if (rollover) rows[i].hist = await dayHistory(code,date)
      rows[i].today_curve = await curve(code,date,time).catch(()=>[])
    }
  }
  await Promise.all(Array.from({length:5},worker))
  if (rollover) {
    const calendar = rows[0].hist.map(x=>x[0])
    if (rows.some(row=>row.hist.some(([d],i)=>d!==calendar[i]))) throw Error('Mismatched calendars')
  }
  return {rows,date,time,generated:new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ')}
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
