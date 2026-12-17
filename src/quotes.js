/** Apply only trusted numeric fields. Historical shares and the calibration curves
 * stay pinned to the source snapshot until a new full dataset is supplied. */
export function mergeQuotes(base, {rows, date, time, generated}) {
  if (!Array.isArray(rows) || rows.length !== base.items.length ||
      !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(generated) ||
      !/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d\d:\d\d$/.test(time) ||
      date+' '+time < base.snapshot_time) throw Error('Invalid quote set')
  const items = base.items.map((item,i)=>{
    const q = rows[i]
    if (![q.amount_yi,q.price,q.pct,q.net_yi??0,q.mktcap_yi??0].every(Number.isFinite) ||
      !Array.isArray(q.today_curve) || q.today_curve.some(([t,v])=>!/^\d\d:\d\d$/.test(t)||!Number.isFinite(v)) ||
      (q.hist && (!Array.isArray(q.hist)||q.hist.length!==20||q.hist.some(([d,v])=>!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(v))))) throw Error('Incomplete quote')
    const hist = q.hist ?? item.hist
    if (date!==base.trade_date && !q.hist) throw Error('Missing history')
    const avg20_yi = q.hist ? hist.reduce((sum,[,v])=>sum+v,0)/20 : item.avg20_yi
    return {...item, date, hist, avg20_yi, price:q.price, pct:q.pct, ts:q.ts,
      amount_yi:q.amount_yi, mktcap_yi:q.mktcap_yi ?? item.shares_yi*q.price,
      net_yi:q.net_yi, active_net_buy_yi:q.net_yi,
      net_status:q.net_yi==null?'unavailable':'tencent_outer_inner',
      today_curve:q.today_curve}
  })
  const core=items.filter(x=>x.group==='core')
  const curves=core.filter(x=>x.today_curve.length).length
  const pool_series = date===base.trade_date ? base.pool_series : {
    dates:core[0].hist.map(([d])=>d),
    amount_yi:core[0].hist.map((_,i)=>core.reduce((sum,x)=>sum+x.hist[i][1],0))
  }
  return {...base, items, pool_series, stale:false, trade_date:date, quote_trade_date:date,
    snapshot_date:date, align_hhmm:time, generated_at:generated, snapshot_time:date+' '+time,
    noCurve:curves===0, localNote:'腾讯行情 · 分时 '+curves+'/'+core.length+
      ' · 进度基准 '+base.trade_date+' · 份额截至 '+base.shares_panel.dates.at(-1)}
}
