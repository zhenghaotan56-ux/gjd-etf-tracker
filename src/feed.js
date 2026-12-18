import baseline from './baseline.json' with { type: 'json' }

const validTime = /^\d{14}$/
const dayOf = ts => ts.slice(0,4)+'-'+ts.slice(4,6)+'-'+ts.slice(6,8)
const timeOf = ts => ts.slice(8,10)+':'+ts.slice(10,12)

export function parseQuotes(text, symbols) {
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
    rows.set(match[1], {symbol:match[1], ts, price, pct, amount_yi:amount, net_yi:net, mktcap_yi:+f[45] || null})
  }
  const list = symbols.map(code => rows.get(code))
  if (list.some(q => !q) || new Set(list.map(q => dayOf(q.ts))).size !== 1) throw Error('Incomplete market snapshot')
  return list
}

const quoteHosts = ['qt.gtimg.cn','web.sqt.gtimg.cn']
const historyCache = new Map()

async function read(url, signal, timeout=4000) {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    redirect:'error', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store'
  })
  if (!response.ok) throw Error('HTTP '+response.status)
  return response.text()
}

async function latest(codes, base, signal, request) {
  for (const host of quoteHosts) {
    try {
      // Only ASCII fields are used. The GBK fund names come from the snapshot.
      const rows = parseQuotes(await request('https://'+host+'/q='+codes.join(','),signal),codes)
      const ts = rows.map(q=>q.ts).sort()[0]
      const date=dayOf(ts), time=timeOf(ts)
      if (date+' '+time < base.snapshot_time || time<'09:30') throw Error('Old or pre-market quote')
      return {date,time,rows}
    } catch(error) {
      console.warn('Quote provider failed:',host,error.name,error.message)
      if (signal.aborted) break
    }
  }
  throw Error('QUOTE_UNAVAILABLE')
}

export function dailyHistory(data,code,date) {
  if (data?.code!==code.slice(2)) throw Error('Wrong instrument')
  const bars=data.klines.map(line=>line.split(','))
  if(!bars.some(([d])=>d===date)) throw Error('Stale calendar')
  const hist=bars.filter(([d])=>d<date).slice(-20).map(row=>[row[0],Number.parseFloat(row[6])/1e8])
  if(hist.length!==20 || hist.some(([day,amt],i)=>!/^\d{4}-\d\d-\d\d$/.test(day) ||
     !Number.isFinite(amt) || amt<0 || (i>0 && day<=hist[i-1][0]))) throw Error('Incomplete daily history')
  return hist
}

// Sina's daily bars give volume only. Use 'amount' from complete 5-minute
// sessions, never a price-times-volume approximation or a partial session.
export function minuteHistory(bars,date) {
  const days=new Map()
  for(const bar of bars) {
    const [d,time]=bar.day.split(' ')
    if(!days.has(d)) days.set(d,new Map())
    days.get(d).set(time,Number.parseFloat(bar.amount))
  }
  if(!days.has(date)) throw Error('Stale calendar')
  const dates=[...days.keys()].filter(d=>d<date).sort().slice(-20)
  if(dates.length!==20) throw Error('Short minute history')
  return dates.map(d=>{
    const values=days.get(d)
    if(values.size!==48 || !values.has('09:35:00') || !values.has('15:00:00') ||
       [...values.values()].some(a=>!Number.isFinite(a)||a<0)) throw Error('Incomplete session')
    return [d,[...values.values()].reduce((a,b)=>a+b,0)/1e8]
  })
}

async function previousDays(code,date,signal,request) {
  const cached=historyCache.get(code)
  if (cached?.date===date) return cached.hist
  const secid=(code.startsWith('sh')?'1.':'0.')+code.slice(2)
  let hist
  try {
    const raw=await request('https://push2his.eastmoney.com/api/qt/stock/kline/get?fields1=f1,f2&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=0&end=20500101&lmt=22&secid='+secid,signal,2600)
    hist=dailyHistory(JSON.parse(raw).data,code,date)
  } catch {
    if(signal.aborted) return null
    const raw=await request('https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol='+code+'&scale=5&ma=no&datalen=1023',signal,3500)
    hist=minuteHistory(JSON.parse(raw),date)
  }
  historyCache.set(code,{date,hist})
  return hist
}

async function curve(code,date,time,signal,request) {
  const text=await request('https://web.ifzq.gtimg.cn/appstock/app/minute/query?code='+code,signal,2900)
  const series=JSON.parse(text).data[code].data
  if(dayOf(series.date)!==date) return []
  const values=series.data.map(line=>line.split(' '))
    .map(([hm,,,amount])=>[hm.slice(0,2)+':'+hm.slice(2),+amount])
    .filter(([t,a])=>/^\d\d:\d[05]$/.test(t) && t>'09:30' && t<=time && a>0 && Number.isFinite(a))
  return values.map(([t,a])=>[t,a/values.at(-1)[1]])
}

async function fill(rows,signal,task) {
  let next=0
  async function worker(){
    while(!signal.aborted && next<rows.length) await task(rows[next++])
  }
  await Promise.all(Array.from({length:6},worker))
}

export async function loadQuotes(base,request=read) {
  const codes=base.items.map(i=>i.tcode)
  const {rows,date,time}=await latest(codes,base,AbortSignal.timeout(8400),request)
  const generated=new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ')
  const rolling=date>base.trade_date
  const bundled=rolling && date===baseline.tradeDate
  for (const row of rows) {
    row.today_curve=[]
    if(rolling) row.hist=bundled ? baseline.dates.map((d,i)=>[d,baseline.amount[row.symbol][i]]) : null
  }

  // A slow or unavailable secondary feed must not invalidate live prices.
  await supplementQuotes({rows,date,time},request,rolling&&!bundled ? 13000 : 7000)
  const missing=rows.filter(r=>r.hist===null)
  if(missing.length) console.warn('History unavailable:',date,missing.map(r=>r.symbol).join(','))
  if(rows.every(r=>!r.today_curve.length)) console.warn('No intraday curves:',date,time)
  return {rows,date,time,generated}
}

export async function supplementQuotes({rows,date,time},request=read,budget=6500) {
  const signal=AbortSignal.timeout(budget)
  await Promise.all([
    fill(rows.filter(r=>!r.today_curve.length),signal,async row=>{
      row.today_curve=await curve(row.symbol,date,time,signal,request).catch(()=>[])
    }),
    fill(rows.filter(r=>r.hist===null),signal,async row=>{
      row.hist=await previousDays(row.symbol,date,signal,request).catch(()=>null)
    })
  ])
}
