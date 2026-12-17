import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseQuotes } from '../server/market.mjs'
import { mergeQuotes } from '../src/quotes.js'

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
