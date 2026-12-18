import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseQuotes } from '../server/market.mjs'
import { mergeQuotes } from '../src/quotes.js'
import { dailyHistory, minuteHistory, loadQuotes, supplementQuotes } from '../src/feed.js'

const base=JSON.parse(readFileSync(new URL('../src/snapshot.json',import.meta.url)))
function quote(code='sh510300',ts='20261217110000') {
  const f=Array(46).fill('')
  Object.assign(f,{2:code.slice(2),3:'4.08',7:'300',8:'100',30:ts,32:'0.22',37:'15000',45:'2449.5'})
  return 'v_'+code+'="'+f.join('~')+'";'
}

test('turnover and net converted from ten thousand yuan to yi',()=>{
  const [q]=parseQuotes(quote(),['sh510300'])
  assert.equal(q.amount_yi,1.5)
  assert.equal(q.net_yi,.75)
  assert.equal(q.pct,.22)
})
test('reject mixed trading dates or partial quotes',()=>{
  const codes=['sh510300','sz159919']
  assert.throws(()=>parseQuotes(quote(),codes))
  assert.throws(()=>parseQuotes(quote()+quote(codes[1],'20261216150000'),codes))
})
test('snapshot reconciliation, dates and pool membership',()=>{
  assert.equal(base.items.length,24)
  const core=base.items.filter(i=>i.group==='core')
  assert.equal(core.length,20)
  assert.ok(Math.abs(core.reduce((s,i)=>s+i.amount_yi,0)-base.preview.sum_amount_yi)<.01)
  assert.equal(base.history.dates.filter(d=>d<base.trade_date).length,165)
  for(const d of base.history.dates) assert.equal(base.history.by_date[d].a.length,24)
  assert.equal(base.shares_panel.dates.length,260)
  assert.ok(Math.abs(base.shares_panel.checks.residual_yi)<.1)
})
test('refresh preserves reported history, rejects stale values and missing baselines',()=>{
  const rows=parseQuotes(base.items.map(x=>quote(x.tcode)).join('')).map(q=>({...q,today_curve:[]}))
  const payload={rows,date:base.trade_date,time:'11:00',generated:'2026-12-17 11:00:00'}
  const refreshed=mergeQuotes(base,payload)
  assert.equal(refreshed.noCurve,true)
  assert.equal(refreshed.shares_panel,base.shares_panel)
  assert.equal(refreshed.history,base.history)
  assert.notEqual(base.items[0].amount_yi,refreshed.items[0].amount_yi)
  assert.throws(()=>mergeQuotes(base,{...payload,time:'09:35'}))
  assert.throws(()=>mergeQuotes(base,{...payload,date:'2026-12-18'}))
})

test('a provider timeout falls back to an independent quote endpoint and verified daily data',async()=>{
  const payload=await loadQuotes(base,async url=>{
    if(url.startsWith('https://web.sqt.gtimg.cn/'))return base.items.map(x=>quote(x.tcode,'20261218140500')).join('')
    throw Error('test timeout')
  })
  const next=mergeQuotes(base,payload)
  assert.equal(next.snapshot_time,'2026-12-18 14:05')
  assert.equal(next.noBaseline,false)
  assert.equal(next.noCurve,true)
  assert.equal(next.pool_series.dates.at(-1),'2026-12-17')
  assert.equal(next.items[0].ratio_raw,1.5/next.items[0].avg20_yi)
  assert.ok(Math.abs(next.pool_series.amount_yi.at(-1)-366.20138)<.0001)
})

test('one failed daily series cannot discard prices or silently reuse a previous turnover average',async()=>{
  const date='2026-12-21'
  const dates=base.items[0].hist.slice(2).map(([d])=>d).concat('2026-12-17','2026-12-18',date)
  const request=async url=>{
    if(url.includes('/q='))return base.items.map(x=>quote(x.tcode,'20261221140500')).join('')
    if(url.includes('push2his')){
      const code=url.slice(-6)
      if(code==='510300')throw Error('test timeout')
      return JSON.stringify({data:{code,klines:dates.map(d=>[d,1,2,3,4,5,200000000].join(','))}})
    }
    throw Error('test timeout')
  }
  const payload=await loadQuotes(base,request)
  const partial=mergeQuotes(base,payload)
  assert.equal(partial.items[0].amount_yi,1.5)
  assert.equal(partial.items[0].avg20_yi,null)
  assert.equal(partial.items[1].avg20_yi,2)
  assert.equal(partial.noBaseline,true)
  await supplementQuotes(payload,async url=>{
    if(!url.includes('push2his'))throw Error('test timeout')
    return JSON.stringify({data:{code:'510300',klines:dates.map(d=>d+',1,2,3,4,5,200000000')}})
  })
  assert.equal(mergeQuotes(base,payload).noBaseline,false)
  payload.rows[0].hist[0][0]='2026-01-01'
  assert.equal(mergeQuotes(base,payload).noBaseline,true)
})

test('reject stale calendars, malformed daily values, and incomplete 5-minute sessions',()=>{
  const code='sh510300',date='2026-12-18'
  const bars=base.items[0].hist.map(([d])=>d+',1,2,3,4,5,100')
  assert.throws(()=>dailyHistory({code:'510300',klines:bars},code,date))
  assert.throws(()=>dailyHistory({code:'510300',klines:[...bars,'2026-12-17,1,2,3,4,5,',date]},code,date))
  const minutes=base.items[0].hist.flatMap(([d])=>Array.from({length:48},(_,i)=>{
    const min=575+i*5+(i>=24?90:0)
    const time=String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0')
    return {day:d+' '+time+':00',amount:'100000000'}
  }))
  minutes.push({day:date+' 09:35:00',amount:'2500'})
  assert.equal(minuteHistory(minutes,date)[0][1],48)
  assert.throws(()=>minuteHistory(minutes.slice(1),date))
})
