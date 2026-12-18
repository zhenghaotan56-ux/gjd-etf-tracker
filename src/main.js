import initial from "./snapshot.json";
import { mergeQuotes } from "./quotes.js";
import { loadQuotes, supplementQuotes } from "./feed.js";
import { mergeEvents, releases } from './events.js';

const quoteKey='gjd-quotes:'+initial.generated_at;
const newsKey='gjd-releases:v1';
function saved(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function save(key,value) {
  try { localStorage.setItem(key,JSON.stringify(value)); } catch { /* private browsing */ }
}
function startingSnapshot(){
  try { return mergeQuotes(initial,saved(quoteKey)); } catch { return initial; }
}
let S;
function startApp(snapshot){
  "use strict";
  S = snapshot;
  const $ = id => document.getElementById(id);
  const fmt = (n,d=2) => (n==null||isNaN(n)) ? '—' : Number(n).toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d});
  const signed = (n,d=2) => n==null ? '—' : (n>0?'+':'') + fmt(n,d);
  const cls = n => n==null ? 'muted' : (n>0?'up':(n<0?'down':'muted'));
  const WD = ['周日','周一','周二','周三','周四','周五','周六'];
  function fmtDate(d){ const p=d.split('-'); const dt=new Date(+p[0],+p[1]-1,+p[2]); return d+' '+WD[dt.getDay()]; }

  // 快照自带行情日期与行情时点：据此进入「实时视图」——日内累计只画到行情时点，
  // 与顶部结论、表格同一时点口径；快照为历史日（stale）时仍按全天口径展示。
  function liveFrom(s){
    return {live:!s.stale,
            liveAt:s.generated_at||null,
            liveDate:s.quote_trade_date||s.snapshot_date||null,
            liveQuoteTime:(s.align_hhmm||(s.snapshot_time?String(s.snapshot_time).slice(11):null))||null};
  }
  const state = Object.assign({status:'cached',asof:null, cache:{}, refreshing:false, range:12,
                 sortKey:'paiwork', sortDir:-1,
                 items:S.items.map(x=>Object.assign({},x))}, liveFrom(S));

  function isHist(){ return !!state.asof; }
  function activeItems(){ return isHist() ? histItems(state.asof) : state.items; }

  // 页面上的「数据截至」一律取快照自带的行情日期与生成时间，与服务端重算结果一致。
  // 只改标签不改数据源——份额、20 日均额、分时形态均由服务端同一次取数一并产出。
  function liveDay(){ return state.live ? (state.liveDate || S.trade_date) : S.trade_date; }
  function todayISO(){ const d=nowInfo().date; return d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8); }
  // 是否已收全天：以行情自身时间判断（腾讯快照 ts），本机时钟只作没有行情时间时的兜底。
  // 盘中刷新必须写「截至 HH:MM 累计」，不能把盘中累计额说成全天。
  function liveFull(){
    if(!state.live) return S.mode === 'close';
    if(state.liveQuoteTime) return hhmm2min(state.liveQuoteTime) >= 900;  // 15:00 之后
    const ni=nowInfo(); return ni.after || ni.weekend;
  }
  function liveHHMM(){ return state.live ? (state.liveQuoteTime || nowInfo().hhmm) : S.snapshot_time.slice(11); }
  // 盘中 / 午休 / 收盘 三个口径也按行情自身时间切，不用本机时钟：
  // 行情滞后时（如 14:00 的快照在 17:00 才刷）按本机时钟会把盘中累计额当成全天额去比。
  function livePhase(){
    const m = hhmm2min(state.liveQuoteTime || nowInfo().hhmm);
    if(m >= 900) return 'after';
    if(m >= 780) return 'trading';
    if(m >= 690) return 'lunch';
    if(m >= 570) return 'trading';
    return 'after';
  }
  function t1Note(){
    if(isHist()) return '';
    const d = (S.shares_panel && S.shares_panel.dates) || [];
    if(!d.length) return '';
    return ' 份额按日频披露、T+1 才可得，最新一期只到 ' + d[d.length - 1] + '；刷新行情不会改动份额面板与加仓指数，当日份额要等下一交易日。';
  }

  // 份额卡片抬头：把「份额截止到哪一天」写在标题行，光看小字容易以为点了刷新却没动
  function shareHead(){
    const dd=(S.shares_panel&&S.shares_panel.dates)||[];
    if(!dd.length) return '';
    const last=dd[panelEnd()];
    if(!last) return '';
    return '份额截至 '+last.slice(5)+'（T+1）';
  }

  const historyNetBasis = '申赎来自一级市场申购赎回，内外盘来自二级市场逐笔成交方向。两者不是一条公式，只在所选日看方向，不跨口径比大小。';
  function historyIndex(H){
    return new Map((H.codes||S.items.map(it=>it.code)).map((code,i)=>[String(code),i]));
  }
  function histSharesStale(d, byCode){
    const days=S.shares_panel?.stale_days;
    if(Array.isArray(days)) return days.includes(d);
    const H=S.history, j=H.dates.indexOf(d);
    if(j<1) return false;
    const curr=H.by_date[d]?.s, prev=H.by_date[H.dates[j-1]]?.s;
    if(!Array.isArray(curr)||!Array.isArray(prev)) return false;
    const markets=new Map();
    S.items.forEach(it=>{
      const i=byCode.get(String(it.code));
      if(it.group!=='core'||!Number.isFinite(curr[i])||!Number.isFinite(prev[i])) return;
      const key=it.tcode.slice(0,2);
      if(!markets.has(key)) markets.set(key,{same:0,n:0});
      const m=markets.get(key);
      m.n++;
      if(curr[i]===prev[i]) m.same++;
    });
    return [...markets.values()].some(m=>m.same/m.n>=0.7);
  }
  function histItems(d){
    if(state.cache[d]) return state.cache[d];
    const H=S.history, j=H.dates.indexOf(d), h=H.by_date[d];
    const byCode=historyIndex(H), stale=histSharesStale(d,byCode);
    const out=S.items.map(base=>{
      const i=byCode.get(String(base.code));
      const a=h.a[i]??null, b=h.b[i]??null, c=h.c[i]??null, sh=h.s[i]??null;
      const sub=Number.isFinite(h.sub?.[i]) ? h.sub[i] : null;
      const net=stale ? null : sub;
      const hist=[];
      for(let k=Math.max(0,j-19);k<=j;k++){
        const v=H.by_date[H.dates[k]].a[i];
        if(v!=null) hist.push([H.dates[k],v]);
      }
      return Object.assign({}, base, {
        amount_yi:a, avg20_yi:b, pct:h.p[i]||0, price:c,
        shares_yi:sh, subscr_net_yi:net, subscr_asof:d, shares_asof:d,
        mktcap_yi:(c&&sh)?c*sh:null, net_yi:net, ratio_adj:null,
        net_status:stale?'shares_stale':(net==null?'unavailable':'subscr_proxy'),
        ratio_raw:(Number.isFinite(a)&&b>0)?a/b:null, progress:1, hist:hist, today_curve:[], date:d
      });
    });
    state.cache[d]=out; return out;
  }

  function bj(){
    const p = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short',hourCycle:'h23'}).formatToParts(new Date());
    const o={}; p.forEach(x=>o[x.type]=x.value); return o;
  }
  function nowInfo(){
    const b=bj(), wd=b.weekday, h=+b.hour, m=+b.minute, t=h*60+m;
    const weekend = wd==='Sat'||wd==='Sun';
    return {date:b.year+b.month+b.day, hhmm:b.hour+':'+b.minute, weekend,
      trading:!weekend&&((t>=570&&t<690)||(t>=780&&t<900)),
      lunch:!weekend&&t>=690&&t<780,
      after:!weekend&&t>=900};
  }
  function hhmm2min(s){ const p=String(s||'0:0').split(':'); return (+p[0]||0)*60+(+p[1]||0); }
  function shapeAt(shape, t){
    if(!shape||!shape.length) return null;
    const tx=hhmm2min(t), n=shape.length;
    if(tx<=hhmm2min(shape[0][0])) return shape[0][1];
    if(tx>=hhmm2min(shape[n-1][0])) return shape[n-1][1];
    for(let i=1;i<n;i++){
      const t1=hhmm2min(shape[i][0]);
      if(tx<=t1){
        const t0=hhmm2min(shape[i-1][0]);
        if(t1<=t0) return shape[i][1];
        return shape[i-1][1]+(shape[i][1]-shape[i-1][1])*(tx-t0)/(t1-t0);
      }
    }
    return shape[n-1][1];
  }
  // 历史日的基准形态：该日之前最多 20 个有分钟数据交易日的「同时点累计占比」均值
  function baseShapeFor(d){
    const B=S.base_shapes;
    if(!B||!B.by_date) return null;
    const mat=B.by_date[d];
    if(!mat) return null;
    return {mat:mat, n:(B.n&&B.n[d])||0};
  }
  function progressOf(it){
    if(isHist()) return 1;
    if(S.stale) return 1;
    if(state.live){
      const ph=livePhase(), hh=state.liveQuoteTime||nowInfo().hhmm;
      if(ph==='after') return 1;
      if(ph==='lunch') return shapeAt(it.shape,'11:30')||1;
      if(ph==='trading') return Math.min(1,shapeAt(it.shape,hh)||0.5);
      return 1;
    }
    return S.align ? (it.progress||1) : 1;
  }

  function metrics(){
    const list=activeItems();
    const core=list.filter(x=>x.group==='core');
    let amt=0, base=0, baseAdj=0, net=0, cap=0, wpct=0, netN=0, amtN=0;
    core.forEach(it=>{
      const p=progressOf(it), b=it.avg20_yi||0;
      if(Number.isFinite(it.amount_yi)){ amt += it.amount_yi; amtN++; }
      base += b;
      baseAdj += b*p;
      if(it.net_yi!=null){ net += it.net_yi; netN++; }
      if(it.mktcap_yi){ cap += it.mktcap_yi; wpct += (it.pct||0)*it.mktcap_yi; }
    });
    if(!isHist() && S.noBaseline) { base=0; baseAdj=0; }
    return {core, amt, base, baseAdj, net: netN?net:null, netN,
            ratio: amtN&&baseAdj>0?amt/baseAdj:null, raw: amtN&&base>0?amt/base:null,
            done: base>0?baseAdj/base:1, wpct: cap>0?wpct/cap:null};
  }

  function verdict(){
    const m=metrics();
    const hist=isHist();
    const staleShares=hist&&m.core.some(x=>x.net_status==='shares_stale');
    const intraday=state.live ? (!S.stale && livePhase()!=='after') : S.align;
    let level='cool', title='没看出上班迹象', reason='';
    const baseLabel = hist ? '前20日均额' : (intraday ? '历史同时点均值' : '20日均额');
    const netLabel = hist ? '份额申赎近似净额' : '主动净买入';
    const netPhrase = netLabel+(m.net==null ? '不可得' : ' '+signed(m.net,1)+' 亿元');
    if(m.ratio==null){ title='数据不足'; reason='核心池缺少成交额或'+baseLabel+'，无法判断。'; }
    else if(m.ratio>=1.8 && m.net>0){
      level='hot'; title='大概率上班了';
      reason='GJD 池成交额达到'+baseLabel+'的 '+fmt(m.ratio,2)+' 倍，'+netPhrase+'。'+(hist?'放量与净申购同时出现，符合强信号条件。':'放量 + 净买入同向，是典型的护盘量价特征。');
    } else if(m.ratio>=1.3 && m.net>0){
      level='mid'; title='有护盘迹象';
      reason='成交额放大到'+baseLabel+'的 '+fmt(m.ratio,2)+' 倍，'+netPhrase+(hist?'，份额方向偏净申购，但放量倍数未到强信号。':'，方向偏买，但力度还不构成强信号。');
    } else if(m.ratio>=1.8){
      level='mid'; title=(m.net==null?'放量了，方向不明确':'放量了，方向不对');
      reason='成交额放大到'+baseLabel+'的 '+fmt(m.ratio,2)+' 倍，'+netPhrase+'。'+(m.net==null?'':(hist?'虽明显放量，但份额没有呈现净申购。':'大额成交未必是买盘，更像换手或出货，不能直接算上班。'));
    } else if(m.ratio>=1.3){
      level='mid'; title='成交活跃，证据不够';
      reason='成交额达到'+baseLabel+'的 '+fmt(m.ratio,2)+' 倍，'+netPhrase+(m.net==null?'，方向证据缺失。':'，净额未呈现正向信号。');
    } else {
      reason='成交额只有'+baseLabel+'的 '+fmt(m.ratio,2)+' 倍，'+netPhrase+'，放量倍数未达 1.3×。';
    }
    if(hist){
      if(staleShares) reason+=' 份额源未日更：至少一个市场有 70% 或以上可比较标的份额与上一交易日完全相同，当天净额留空，不按零申赎处理。';
      else if(m.net==null) reason+=' 当日缺少可用于估算净额的读数，不把缺值当成零申赎。';
      reason+=' '+historyNetBasis;
      return {m,level,title,reason,hist,staleShares};
    }
    if(S.noBaseline){
      return {m,level,title:'行情已更新，日线待补齐',reason:'已取得当日成交额和涨跌幅。近 20 个交易日数据不完整，暂不计算放量倍数和信号。',hist:false}
    }
    if(m.net==null && m.ratio!=null){
      reason += ' 当前运行环境取不到外盘/内盘，方向判断缺一项关键证据，只能按成交额说放量，不把放量直接当成护盘。';
    }
    if(!state.live && S.align){
      reason += '（盘中快照 '+S.snapshot_time.slice(11)+'：分母按当时历史进度 '+fmt(m.done*100,1)+'% 折算；打开页面时的行情不会自动更新）';
    } else if(state.live && livePhase()==='trading'){
      reason += '（'+liveHHMM()+' 实时行情：历史平均已走完全天 '+fmt(m.done*100,1)+'%，分母已同比例缩小）';
    } else if(state.live && livePhase()==='lunch'){
      reason += '（午间休市，成交额锁定 11:30，基准按历史同时点进度折算）';
    } else if(state.live){
      reason += '（'+liveDay()+' 已收盘，按全天口径对比）';
    }
    if(S.share_integrity && Object.values(S.share_integrity).some(x=>x.suspect)){
      reason += ' 注：部分市场当日份额与上一日完全一致，判定为份额源未日更，申赎列不给数字。';
    }
    return {m, level, title, reason, hist:false};
  }

  function card(k,v,n,extra){
    return '<div><div class="k">'+k+'</div><div class="v num">'+v+'</div><div class="n">'+n+'</div>'+(extra||'')+'</div>';
  }

  function renderVerdict(){
    const v=verdict(), m=v.m;
    const el=$('verdict');
    el.className='verdict '+v.level;
    $('vtitle').textContent=v.title;
    $('vtitle').className='vtitle '+(v.level==='cool'?'cool':'');
    $('vreason').textContent=v.reason;
    $('vlabel').textContent = v.hist ? ('历史复盘 · '+fmtDate(state.asof))
      : (state.live ? ((liveDay()<todayISO()?'最近行情':(state.status==='fresh'?'今日结论':'行情快照'))+' · '+liveDay()+' '+liveHHMM())
        : (((S.mode==='close') ? '收盘复盘' : ((S.mode==='intraday'||S.mode==='lunch') ? '盘中快照' : '休市 · 最近交易日'))+' · '+S.snapshot_time));
    $('vstampNum').textContent=(m.ratio==null?'—':fmt(m.ratio,2)+'×');
    $('vstampNum').className='vnum '+(m.ratio>=1.8?'':'cool');
    const aligned = !v.hist && (state.live ? (!S.stale && livePhase()!=='after') : S.align);
    $('vstampLabel').textContent = v.hist ? '较前20日均额' : (aligned ? '较历史同时点均值' : '较20日均额');
    $('thRatioLabel').textContent = aligned ? '同时点倍数' : '较20日均';
    $('thNetLabel').textContent = v.hist ? '申赎近似净额' : '主动净买入';
    const histNetNote='份额申赎近似口径，非内外盘'
      +(v.staleShares?' · 份额源未日更':'')
      +(m.netN<m.core.length?' · '+m.netN+'/'+m.core.length+' 只有读数':'');
    const bars = m.ratio==null?0:Math.min(100,m.ratio/2.5*100);
    const netTxt = m.net==null ? '—' : signed(m.net,1)+' 亿';
    $('mgrid').innerHTML =
      card('GJD 合计成交额', fmt(m.amt,1)+' 亿',
           v.hist ? '前20日均额 '+fmt(m.base,1)+' 亿' : S.noBaseline ? '缺少完整日均额' : (aligned ? '已达成全天日均 '+fmt(m.raw,2)+'×' : '20日均额 '+fmt(m.base,1)+' 亿')) +
      card('成交额放大倍数', (m.ratio==null?'—':fmt(m.ratio,2)+'×'),
           !v.hist && S.noBaseline ? '等待近 20 日数据' : v.hist ? fmt(m.amt,1)+' ÷ '+fmt(m.base,1)+'（全天口径）'
                  : (aligned
                      ? '= '+fmt(m.amt,1)+' ÷ '+fmt(m.baseAdj,1)+'；分母 = 20日均额 × 进度 '+fmt(m.done*100,1)+'%'
                      : fmt(m.amt,1)+' ÷ 20日均额 '+fmt(m.base,1)+'；阈值 1.8× 为强信号'),
           '<div class="bar"><span style="width:'+bars.toFixed(1)+'%"></span></div>') +
      card('合计主动净买入', netTxt, v.hist ? histNetNote : (state.items.some(function(x){return x.net_status==='tencent_outer_inner';}) ? '内外盘推算，非基金申赎' : (!state.items.some(function(x){return x.net_yi!=null;}) ? '外盘/内盘源未开放，暂不可得' : '数据商净流入口径，非基金申赎'))) +
      card('池内加权涨跌', (m.wpct==null?'—':signed(m.wpct,2)+'%'), '规模加权 · '+(v.hist?state.asof:liveDay()));
    const g=$('mgrid');
    g.children[2].querySelector('.v').className='v num '+(m.net==null?'muted':cls(m.net));
    g.children[3].querySelector('.v').className='v num '+cls(m.wpct);
  }

  // ---------- SVG ----------
  function svg(w,h,inner){
    return '<svg class="chart" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="xMidYMid meet" role="img">'+inner+'</svg>';
  }
  function txt(x,y,s,opt){
    const o=opt||{};
    return '<text x="'+x+'" y="'+y+'" font-size="'+(o.size||10)+'" fill="'+(o.fill||'#738196')+'" text-anchor="'+(o.anchor||'middle')+'" font-weight="'+(o.weight||400)+'">'+s+'</text>';
  }
  function line(x1,y1,x2,y2,opt){
    const o=opt||{};
    return '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+(o.stroke||'#E8EDF4')+'" stroke-width="'+(o.w||1)+'"'+(o.dash?' stroke-dasharray="'+o.dash+'"':'')+'/>';
  }
  function poolSeries(){
    if(!poolSeries.cache){
      const H=S.history, coreIdx=[];
      S.items.forEach((it,i)=>{ if(it.group==='core') coreIdx.push(i); });
      poolSeries.cache=H.dates.map(d=>{
        const arr=H.by_date[d];
        return coreIdx.reduce((s,i)=>s+(arr.a[i]||0),0);
      });
    }
    return poolSeries.cache;
  }

  // ---------- 图表悬浮数据提示 ----------
  function ctipRow(k,v,cls){
    return '<div><span class="k">'+k+'</span><b class="'+(cls||'')+'">'+v+'</b></div>';
  }
  // 每个容器只绑一次监听，重绘时只更新配置，避免监听器随重绘累加
  function attachHover(id,cfg){
    const host=$(id); if(!host) return;
    host.classList.add('cwrap');
    const svgEl=host.querySelector('svg'); if(!svgEl) return;
    host._cfg=cfg;
    let tip=host.querySelector('.ctip');
    if(!tip){ tip=document.createElement('div'); tip.className='ctip'; host.appendChild(tip); host._tip=tip; }
    let xh=svgEl.querySelector('.xh');
    if(!xh){
      xh=document.createElementNS('http://www.w3.org/2000/svg','line');
      xh.setAttribute('class','xh');
      xh.setAttribute('stroke','#738196'); xh.setAttribute('stroke-width','1');
      xh.setAttribute('stroke-dasharray','3 3');
      xh.setAttribute('y1',cfg.pt); xh.setAttribute('y2',cfg.pt+cfg.ph);
      xh.style.display='none';
      svgEl.appendChild(xh);
    }
    if(host._bound) return;
    host._bound=true;
    function geom(){
      const s=host.querySelector('svg'); if(!s) return null;
      const vb=s.viewBox.baseVal, r=s.getBoundingClientRect();
      const sc=Math.min(r.width/vb.width, r.height/vb.height);
      return {s:s,r:r,sc:sc,ox:r.left+(r.width-vb.width*sc)/2,oy:r.top+(r.height-vb.height*sc)/2};
    }
    function hide(){
      const t=host._tip, s=host.querySelector('svg .xh');
      if(t) t.classList.remove('on');
      if(s) s.style.display='none';
    }
    function show(ev){
      const g=geom(), c=host._cfg, t=host._tip;
      if(!g||!c||!t) return;
      const s=g.s.querySelector('.xh');
      const sx=(ev.clientX-g.ox)/g.sc;
      let i;
      if(c.mode==='bar') i=Math.floor((sx-c.pl)/c.bw); else i=Math.round((sx-c.pl)/(c.pw/Math.max(1,c.n-1)));
      if(i<0||i>c.n-1){ hide(); return; }
      const gx=c.mode==='bar' ? c.pl+i*c.bw+c.bw/2 : c.pl+c.pw*i/Math.max(1,c.n-1);
      if(s){ s.setAttribute('x1',gx); s.setAttribute('x2',gx); s.setAttribute('y1',c.pt); s.setAttribute('y2',c.pt+c.ph); s.style.display=''; }
      t.innerHTML=c.tip(i);
      t.classList.add('on');
      const hx=g.ox+gx*g.sc-g.r.left;
      t.style.left=Math.max(2,Math.min(g.r.width-t.offsetWidth-2,hx-t.offsetWidth/2))+'px';
      t.style.top=Math.max(2,(ev.clientY-g.r.top)-t.offsetHeight-12)+'px';
    }
    host.addEventListener('mousemove',show);
    host.addEventListener('mouseleave',hide);
  }

  function renderBar(){
    if(!isHist() && S.noBaseline){
      $('barHint').textContent='日线不完整';
      $('chartBar').textContent='暂缺完整的 20 日成交额，最新行情见上方。';
      return;
    }
    let labels, vals;
    if(isHist()){
      const H=S.history, j=H.dates.indexOf(state.asof), s=Math.max(0,j-19);
      labels=H.dates.slice(s,j+1);
      vals=poolSeries().slice(s,j+1);
    } else {
      // 今日柱与顶部结论同一口径：取实时 items 合计（未刷新时它等于快照当日全天额），
      // 不再直接用 preview 值，否则刷新后柱图会停在快照日而与结论打架。
      const m=metrics(), ld=liveDay(), PS=S.pool_series;
      labels=PS.dates.slice(); vals=PS.amount_yi.slice();
      const lastD=labels[labels.length-1];
      // 快照当日的全天额只在 preview 里（pool_series 停在快照前一日），刷新跨日后先补这一天
      if(S.trade_date>lastD && ld>S.trade_date){ labels.push(S.trade_date); vals.push(S.preview.sum_amount_yi); }
      if(labels[labels.length-1]===ld){ vals[vals.length-1]=m.amt; }
      else { labels.push(ld); vals.push(m.amt); }
      labels=labels.slice(-20); vals=vals.slice(-20);
    }
    const W=620,Hh=250,pl=44,pr=10,pt=14,pb=34;
    const pw=W-pl-pr, ph=Hh-pt-pb;
    const mx=Math.max.apply(null,vals)*1.12||1;
    const bw=pw/vals.length;
    let g='';
    for(let i=0;i<=3;i++){
      const y=pt+ph-ph*i/3;
      g+=line(pl,y,pl+pw,y,{stroke:'#E8EDF4'});
      g+=txt(pl-6,y+3,fmt(mx*i/3,0),{anchor:'end'});
    }
    vals.forEach((v,i)=>{
      const h=Math.max(1.5,v/mx*ph), x=pl+i*bw+bw*0.18, y=pt+ph-h;
      const last=i===vals.length-1;
      g+='<rect x="'+x.toFixed(1)+'" y="'+y.toFixed(1)+'" width="'+(bw*0.64).toFixed(1)+'" height="'+h.toFixed(1)+'" rx="1.5" fill="'+(last?'#F03542':'#D7E0EC')+'"><title>'+labels[i]+'：'+fmt(v,1)+' 亿元</title></rect>';
      if(i%4===0||last) g+=txt(x+bw*0.32,pt+ph+15,labels[i].slice(5),{size:9});
      if(last) g+=txt(x+bw*0.32,y-5,fmt(v,0),{size:9,fill:'#F03542',weight:700});
    });
    g+=line(pl,pt+ph,pl+pw,pt+ph,{stroke:'#D7E0EC'});
    $('chartBar').innerHTML=svg(W,Hh,g);
    const b20=isHist()?vals:vals.slice(0,-1);
    const bmean=isHist()?b20.reduce(function(a,b){return a+b;},0)/Math.max(1,b20.length):metrics().base;
    const bmax=Math.max.apply(null,vals)||0;
    attachHover('chartBar',{n:vals.length,pl:pl,pw:pw,pt:pt,ph:ph,bw:bw,mode:'bar',tip:function(i){
      const v=vals[i]||0, rr=bmean?(v/bmean):null;
      return '<div><b>'+labels[i]+'</b></div>'
        +ctipRow('合计成交额',fmt(v,2)+' 亿')
        +ctipRow('近20日均值',fmt(bmean,2)+' 亿')
        +ctipRow('较均值',rr==null?'—':fmt(rr,2)+'×',rr==null?'':(rr>=1?'up':'down'))
        +ctipRow('占图示最高',fmt(bmax?v/bmax*100:0,1)+'%')
        +(i===vals.length-1&&!isHist()?('<div class="k2">'+(liveFull()?('全天累计 · '+liveDay()):('截至 '+liveHHMM()+' 累计，非全天'))+'</div>'):'');
    }});
    $('barHint').textContent = isHist() ? '亿元 · '+state.asof+' 及之前 20 个交易日'
      : (liveFull() ? '亿元 · '+liveDay()+' 全天累计' : '亿元 · 截至 '+liveHHMM()+' 累计');
  }

  function renderLine(){
    if(isHist()){
      const dc=S.day_curves && S.day_curves.by_date[state.asof];
      if(!dc){
        $('chartLine').innerHTML='<div class="empty">该日没有分钟级数据<br>新浪 5 分钟 K 仅覆盖近 20 个完整交易日，更早日期只能看日频</div>';
        $('lineNote').textContent='日内分布仅支持近 20 个交易日；日频倍数与份额不受影响。';
        $('lgToday').textContent='当日实际'; $('lgBase').textContent='近 20 日平均进度';
        return;
      }
      const slots=S.day_curves.slots, H=S.history, arr=H.by_date[state.asof];
      const bs=baseShapeFor(state.asof);
      const bn=bs?bs.n:0;
      const today=[], base=[];
      slots.forEach((t,k)=>{
        let a=0,b=null;
        S.items.forEach((it,i)=>{
          if(it.group!=='core') return;
          const amt=arr.a[i]||0, av=arr.b[i]||0;
          const cv=dc[i] && dc[i][k];
          if(cv!=null) a+=amt*cv;
          // 只用「该日之前」的分钟形态；没有就不画蓝线，绝不回退到快照日形态（含未来数据）
          const s=(bs && bs.mat[i]) ? bs.mat[i][k] : null;
          if(s!=null) b=(b||0)+av*s;
        });
        today.push(a); base.push(b);
      });
      drawLineChart(slots,today,bs?base:null);
      $('lineHint').textContent=bs ? ('亿元 · 该日实际 vs 该日之前 '+bn+' 日均形态折算') : '亿元 · 该日实际（无该日之前的分钟形态，不画基准）';
      $('lgToday').textContent='当日实际累计';
      $('lgBase').textContent = bs ? ('该日之前 '+bn+' 日均形态折算') : '基准线不可用';
      const lt=today[today.length-1];
      if(!bs){
        $('lineNote').textContent='该日收盘累计 '+fmt(lt,1)+' 亿。该日之前没有分钟级数据（新浪 5 分钟 K 仅覆盖最近 20 个完整交易日），无法构造「该日之前」的日内形态，因此不画基准虚线——若套用快照日形态，会用到该日之后的信息。';
        return;
      }
      const lb=base[base.length-1];
      $('lineNote').textContent='该日收盘累计 '+fmt(lt,1)+' 亿；按近 20 日平均进度折算的参考值 '+fmt(lb,1)+' 亿'+(lb?'（'+fmt(lt/lb,2)+'×）':'')+'。'
        +'蓝线的水平＝该日之前 20 个交易日成交额均值，形态＝该日之前 '+bn+' 个有分钟数据交易日的同时点累计占比均值，切换日期会同时改变水平与形态。'
        +((bn<20)?' 该日之前可用的分钟交易日不足 20 个，形态样本偏小。':'');
      return;
    }
    const pool=state.items.filter(x=>x.group==='core');
    const core=pool.filter(x=>x.today_curve?.length && x.shape?.length && x.avg20_yi>0);
    const slots=(core[0]&&core[0].shape||[]).map(x=>x[0]);
    if(S.noBaseline || !slots.length){
      $('chartLine').textContent=S.noBaseline?'缺少完整的日线基准':'分时数据不完整';
      $('lineHint').textContent='暂无法对比';
      $('lgToday').textContent='今日累计';
      $('lgBase').textContent='20 日均值累计';
      $('lineNote').textContent='为避免低估，不用部分标的代替全池。最新报价已单独更新。';
      return;
    }
    // 刷新态且当天还没走完：曲线只能画到行情时点。快照日的分时占比是「全天」形态，
    // 不截断就会把 13:00 之后的成交也画出来（2026-11-20 12:05 报障）。
    // 同时用「同一时点占比」归一，保证曲线终点＝当前累计额，否则半天的总额会被全天形态压扁。
    const cutTxt = (state.live && !liveFull()) ? (livePhase()==='lunch' ? '11:30' : liveHHMM()) : null;
    const cutMin = cutTxt ? hhmm2min(cutTxt) : null;
    // 归一化要用「最后一个真正画出来的时点」，不能直接用 cutTxt：行情时间常落在两档五分钟刻度之间
    //（13:06 实际只画到 13:05），拿 13:06 的占比归一会让曲线终点比顶部合计低约 1.4%（2026-11-20 实测 328.5 vs 323.0）。
    const normTxt = cutMin!=null ? (slots.filter(function(t){ return hhmm2min(t)<=cutMin; }).pop() || cutTxt) : null;
    const today=[], base=[];
    slots.forEach(t=>{
      let a=0,b=0;
      core.forEach(it=>{
        const cv=curveAt(it.today_curve||[],t), s=shapeAt(it.shape,t);
        if(cv!=null){
          const norm = normTxt!=null ? (curveAt(it.today_curve||[],normTxt) || 1) : 1;
          a += (it.amount_yi||0)*cv/norm;
        }
        if(s!=null) b += (it.avg20_yi||0)*s;
      });
      // 基准虚线也停在同一个时点：历史形态走完全天，继续画下去等于展示「还没发生」的成交
      const after = cutMin!=null && hhmm2min(t)>cutMin;
      today.push(after ? null : a);
      base.push(after ? null : b);
    });
    const cutIdx = cutMin!=null ? slots.filter(function(t){ return hhmm2min(t)<=cutMin; }).length-1 : null;
    drawLineChart(slots,today,base,cutIdx);
    $('lineHint').textContent=core.length===pool.length?'亿元 · 同时点对比':'仅对比有数据的 '+core.length+'/'+pool.length+' 只';
    $('lgToday').textContent='今日累计'; $('lgBase').textContent='20 日均值累计（按同日历史进度）';
    // 曲线可能被截断，倍数要拿「同一时点」的基准比，不能拿全天均值比半天实际
    let iCut=today.length-1;
    while(iCut>0 && today[iCut]==null) iCut--;
    const lt=today[iCut]||0, lb=base[iCut]||0;
    const when = state.live ? (liveFull() ? liveDay()+' 收盘' : '截至 '+liveHHMM())
                            : '截至 '+S.snapshot_time.slice(11);
    let shapeNote = (state.live && liveDay()!==S.trade_date)
      ? ' 分时形态沿用快照日 '+S.trade_date+' 的占比（页面没有重新抓分钟数据），只有累计总额随刷新变化，形态不跟着变。'
      : '';
    if(cutMin!=null) shapeNote += ' 曲线只画到 '+cutTxt+'，其后的时点尚未发生，留空不画。';
    $('lineNote').textContent=(core.length<pool.length?'分时仅覆盖 '+core.length+' 只，基准采用相同标的，首屏仍统计全池。':'')+when+'：今日累计 '+fmt(lt,1)+' 亿，20 日同日历史均值 '+fmt(lb,1)+' 亿'+(lb?'（'+fmt(lt/lb,2)+'×）':'')+shapeNote;
  }
  function drawLineChart(slots,today,base,cutIdx){
    const W=620,Hh=250,pl=44,pr=10,pt=14,pb=30;
    const pw=W-pl-pr, ph=Hh-pt-pb;
    const mx=Math.max(Math.max.apply(null,base||[0]),Math.max.apply(null,today||[0]))*1.08||1;
    const X=i=>pl+pw*i/(slots.length-1), Y=v=>pt+ph-v/mx*ph;
    let g='';
    for(let i=0;i<=3;i++){
      const y=pt+ph-ph*i/3;
      g+=line(pl,y,pl+pw,y,{stroke:'#E8EDF4'});
      g+=txt(pl-6,y+3,fmt(mx*i/3,0),{anchor:'end'});
    }
    let d1='',d2='';
    if(base) base.forEach((v,i)=>{ if(v!=null) d1+=(d1?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1); });
    today.forEach((v,i)=>{ if(v!=null) d2+=(d2?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1); });
    if(d1) g+='<path d="'+d1+'" fill="none" stroke="#2A66F6" stroke-opacity=".5" stroke-width="2" stroke-dasharray="5 4"/>';
    g+='<path d="'+d2+'" fill="none" stroke="#F03542" stroke-width="2.4"/>';
    // 未收盘时曲线只画到行情时点：14:30 参考线与之后的时间刻度一并省掉，
    // 否则轴上一串「还没发生」的时间会让人以为数据缺失（2026-11-20 12:05 报障）
    const trunc = cutIdx!=null;
    const i1430=slots.indexOf('14:30');
    if(i1430>0 && (!trunc || i1430<=cutIdx)){ g+=line(X(i1430),pt,X(i1430),pt+ph,{stroke:'#D7E0EC',dash:'3 3'}); g+=txt(X(i1430),pt+9,'14:30',{size:9}); }
    [0,12,24,36,47].forEach(i=>{ if(slots[i] && (!trunc || i<=cutIdx)) g+=txt(X(i),pt+ph+15,slots[i],{size:9}); });
    // 截断点单独标一个时刻，读者一眼能看出「线到这里为止」是截止时点，不是漏数据
    if(trunc && slots[cutIdx]) g+=txt(X(cutIdx),pt+ph+15,slots[cutIdx],{size:9,fill:'#F03542'});
    g+=line(pl,pt+ph,pl+pw,pt+ph,{stroke:'#D7E0EC'});
    $('chartLine').innerHTML=svg(W,Hh,g);
    attachHover('chartLine',{n:slots.length,pl:pl,pw:pw,pt:pt,ph:ph,mode:'line',tip:function(i){
      const t=today[i], b=base?base[i]:null, rr=(t!=null&&b)?t/b:null;
      return '<div><b>'+slots[i]+'</b></div>'
        +ctipRow(isHist()?'当日实际累计':'今日累计',t==null?'—':fmt(t,2)+' 亿')
        +ctipRow(isHist()?'近20日进度折算':'历史均值累计',b==null?'—':fmt(b,2)+' 亿')
        +ctipRow('同时点倍数',rr==null?'—':fmt(rr,2)+'×',rr==null?'':(rr>=1?'up':'down'))
        +ctipRow('差额',(t!=null&&b)?signed(t-b,2)+' 亿':'—');
    }});
  }
  function curveAt(curve,t){
    if(!curve||!curve.length) return null;
    const tx=hhmm2min(t);
    if(tx<=hhmm2min(curve[0][0])) return curve[0][1];
    for(let i=1;i<curve.length;i++){
      const t1=hhmm2min(curve[i][0]);
      if(tx<=t1){
        const t0=hhmm2min(curve[i-1][0]);
        return t1<=t0?curve[i][1]:curve[i-1][1]+(curve[i][1]-curve[i-1][1])*(tx-t0)/(t1-t0);
      }
    }
    return curve[curve.length-1][1];
  }

  // ---------- 份额面板：逐日变化 + 区间首日指数 ----------
  // 份额面板区间：右端随所选回看日切换（历史态取 <= 所选日的最后一个份额日）
  function panelEnd(){
    const d=S.shares_panel.dates||[];
    if(!d.length) return 0;
    if(!isHist()) return d.length-1;
    for(let k=d.length-1;k>=0;k--){ if(d[k]<=state.asof) return k; }
    return d.length-1;
  }
  function panelRange(){
    const d=S.shares_panel.dates||[], e=panelEnd();
    if(!d.length) return {i:0,e:0};
    const last=new Date(d[e]+'T00:00:00');
    const cut=new Date(last); cut.setMonth(cut.getMonth()-state.range);
    let i=d.findIndex(x=>new Date(x+'T00:00:00')>=cut);
    if(i<0||i>e) i=0;
    return {i:i, e:e};
  }
  function rangeStart(months){
    const keep=state.range; state.range=months;
    const r=panelRange(); state.range=keep;
    return r.i;
  }
  function renderNet(){
    const P=S.shares_panel, R=panelRange(), i=R.i, e=R.e;
    // 基准日是区间首日；当日变动属于区间之前，从下一交易日起算，才能与「区间末−基准」严格对应
    const d=P.dates.slice(i+1,e+1), v=P.daily_net_yi.slice(i+1,e+1);
    if($('netHead')) $('netHead').textContent=shareHead();
    if(!v.length){ $('chartNet').innerHTML='<div class="empty">暂无份额数据</div>'; return; }
    const W=620,Hh=250,pl=48,pr=48,pt=16,pb=30;
    const pw=W-pl-pr, ph=Hh-pt-pb;
    const mx=Math.max.apply(null,v.map(x=>Math.abs(x||0)))*1.15||1;
    const zy=pt+ph/2, bw=pw/v.length;
    // 区间累计：从区间首日之后第一个交易日起累加，起点 0，走势与右侧轴对应
    const cum=[]; let acc=0;
    v.forEach(x=>{ acc+=(x||0); cum.push(acc); });
    const cLo0=Math.min(0, Math.min.apply(null,cum)), cHi0=Math.max(0, Math.max.apply(null,cum));
    const cPad=((cHi0-cLo0)||1)*0.12;
    const cLo=cLo0-cPad, cHi=cHi0+cPad;
    const Yc=q=>pt+ph-(q-cLo)/((cHi-cLo)||1)*ph;
    const Xc=k=>pl+k*bw+bw*0.5;
    let g='';
    [1,0.5,0,-0.5,-1].forEach(k=>{
      const y=zy-k*(ph/2);
      g+=line(pl,y,pl+pw,y,{stroke:k===0?'#D7E0EC':'#E8EDF4'});
      g+=txt(pl-6,y+3,fmt(k*mx,0),{anchor:'end'});
    });
    // 右轴刻度（累计线）：上界 / 0 / 下界。「0」是锚点，一定保留（起点就落在这条水平线上）；
    // 上界、下界只有在与 0 的纵向间距 ≥11px 时才画，否则会叠成一团（如近1年 79 与 0 只差 3px）
    (function(){
      const y0=Yc(0);
      const list=[{q:0, y:y0}];
      [cHi0,cLo0].forEach(function(q){
        if(q===0) return;
        const y=Yc(q);
        if(y<pt-1||y>pt+ph+1) return;
        if(Math.abs(y-y0)<11) return;
        list.push({q:q, y:y});
      });
      list.sort(function(a,b){ return a.y-b.y; });
      list.forEach(function(t){
        g+=txt(pl+pw+6,t.y+3,fmt(t.q,0),{anchor:'start',size:9,fill:'#2A66F6'});
      });
    })();
    v.forEach((x,k)=>{
      const h=Math.abs(x||0)/mx*(ph/2), y=(x||0)>=0?zy-h:zy;
      g+='<rect x="'+(pl+k*bw+bw*0.18).toFixed(1)+'" y="'+y.toFixed(1)+'" width="'+Math.max(0.8,bw*0.64).toFixed(1)+'" height="'+Math.max(0.6,h).toFixed(1)+'" fill="'+((x||0)>=0?'#F03542':'#00A66A')+'"><title>'+d[k]+' '+signed(x,2)+' 亿份</title></rect>';
      if((k>0 && k%Math.ceil(v.length/6)===0) || k===v.length-1) g+=txt(pl+k*bw+bw*0.5,pt+ph+15,d[k].slice(5),{size:9});
    });
    // 起点：基准日（区间首日）贴在绘图区左边缘，累计＝0。切换区间或回看日时这一天跟着动
    // 基准日标签带年份：近1年区间里首尾都是 11-17，只写月日会读成同一天
    g+=txt(pl,pt+ph+15,P.dates[i].slice(2),{size:9,anchor:'start',fill:'#2A66F6'});
    g+=line(pl,zy,pl+pw,zy,{stroke:'#D7E0EC'});
    // 累计线：从基准日的 0 起画（锚点贴左边缘），之后逐日累加；起点位置随区间与回看日重算
    let cp='M'+pl.toFixed(1)+' '+Yc(0).toFixed(1);
    cum.forEach((q,k)=>{ cp+='L'+Xc(k).toFixed(1)+' '+Yc(q).toFixed(1); });
    if(cLo<0 && cHi>0) g+=line(pl,Yc(0),pl+pw,Yc(0),{stroke:'rgba(42,102,246,.35)',dash:'4 4'});
    g+='<path d="'+cp+'" fill="none" stroke="#fff" stroke-width="4.5" stroke-linejoin="round"/>';
    g+='<path d="'+cp+'" fill="none" stroke="#2A66F6" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>';
    // 起点圆点 + 文字，明确「基准日累计为 0」
    g+='<circle cx="'+pl.toFixed(1)+'" cy="'+Yc(0).toFixed(1)+'" r="2.4" fill="#2A66F6" stroke="#fff" stroke-width="1.2"><title>'+P.dates[i]+' 基准日 · 累计 0 亿份</title></circle>';
    g+=txt(pl+4,Yc(0)-6,'起点 0',{size:9,anchor:'start',fill:'#2A66F6',weight:700});
    const cLastK=cum.length-1, cLast=cum[cLastK];
    g+='<circle cx="'+Xc(cLastK).toFixed(1)+'" cy="'+Yc(cLast).toFixed(1)+'" r="3" fill="#2A66F6" stroke="#fff" stroke-width="1.4"><title>'+d[cLastK]+' 区间累计 '+signed(cLast,1)+' 亿份</title></circle>';
    g+=txt(Xc(cLastK)-5,Yc(cLast)+(cLast>=0?-8:14),signed(cLast,0),{size:9.5,fill:'#2A66F6',weight:700,anchor:'end'});
    $('chartNet').innerHTML=svg(W,Hh,g);
    attachHover('chartNet',{n:v.length,pl:pl,pw:pw,pt:pt,ph:ph,bw:bw,mode:'bar',tip:function(k){
      const val=v[k]||0, tv=P.total_shares_yi[i+1+k], iv=(P.index?P.index[i+1+k]:null);
      const cum=v.slice(0,k+1).reduce(function(a,b){return a+(b||0);},0);
      return '<div><b>'+d[k]+'</b></div>'
        +ctipRow('当日净申赎',signed(val,2)+' 亿份',val>=0?'up':'down')
        +ctipRow('池内总份额',tv==null?'—':fmt(tv,1)+' 亿份')
        +ctipRow('加仓指数',iv==null?'—':fmt(iv,1),iv==null?'':(iv>=100?'up':'down'))
        +ctipRow('区间累计（蓝线）',signed(cum,1)+' 亿份',cum>=0?'up':'down')
        +ctipRow('对照基准',P.dates[i]+' · '+fmt(P.total_shares_yi[i],1)+' 亿份');
    }});
    const sum=v.reduce((a,b)=>a+(b||0),0);
    const base=P.total_shares_yi[i], last=P.total_shares_yi[e];
    const flatDays=v.filter(x=>!x).length;
    $('netNote').textContent='基准日 '+P.dates[i]+' 合计 '+fmt(base,1)+' → '+P.dates[e]+' 合计 '+fmt(last,1)+' 亿份；区间累计净申赎 '+signed(sum,1)+' 亿份（= 区间末 − 基准）。正=净申购，负=净赎回；共 '+v.length+' 个交易日。蓝线以基准日 '+P.dates[i]+' 的 0 为起点（左边缘那个点，切区间/回看日会跟着移）逐日累加，右轴读数；'+(flatDays?'当日净申赎为 0 的有 '+flatDays+' 天（无申赎或份额源未日更），只影响柱高不影响曲线连续性，':'')+'蓝线终点 '+signed(cLast,1)+' 亿份与「区间累计」列同源。'+(isHist()?' 区间右端＝所选回看日 '+state.asof+'。':'')+t1Note();
  }
  function renderIdx(){
    const P=S.shares_panel, R=panelRange(), i=R.i, e=R.e;
    const d=P.dates.slice(i,e+1), tot=P.total_shares_yi.slice(i,e+1);
    if($('idxHead')) $('idxHead').textContent=shareHead();
    const base=tot[0];
    if(!base){ $('chartIdx').innerHTML='<div class="empty">暂无份额数据</div>'; return; }
    const idx=tot.map(x=>x==null?null:100*x/base);
    const vals=idx.filter(x=>x!=null);
    const lo=Math.min.apply(null,vals)*0.97, hi=Math.max.apply(null,vals)*1.03;
    // 右轴：沪深300 收盘点位。序列已在快照里按 shares_panel.dates 逐日对齐（T+1 份额口径），
    // 因此与左轴共用同一日期轴；缺失(非交易日)为 null，直接断点不插补。
    const hsAll=P.hs300_close||null;
    const hs=hsAll?hsAll.slice(i,e+1):null;
    const hsv=hs?hs.filter(v=>v!=null):[];
    const hsOk=hsv.length>1;
    const hLo0=hsOk?Math.min.apply(null,hsv):0, hHi0=hsOk?Math.max.apply(null,hsv):1;
    const hPad=((hHi0-hLo0)||1)*0.08, hLo=hLo0-hPad, hHi=hHi0+hPad;
    const W=620,Hh=250,pl=44,pr=hsOk?48:14,pt=16,pb=30;
    const pw=W-pl-pr, ph=Hh-pt-pb;
    const X=k=>pl+pw*k/(idx.length-1||1), Y=v=>pt+ph-(v-lo)/(hi-lo)*ph;
    const Yh=v=>pt+ph-(v-hLo)/((hHi-hLo)||1)*ph;
    // 右轴刻度的纵向位置：给「基期 100」标签避让用（近3月曾与右轴数字贴成「基期 1003,976」）
    const hTickYs=hsOk?[hLo0,(hLo0+hHi0)/2,hHi0].map(function(v){ return Yh(v); }):[];
    let g='';
    [0,1,2,3].forEach(k=>{
      const v=lo+(hi-lo)*k/3, y=Y(v);
      g+=line(pl,y,pl+pw,y,{stroke:'#E8EDF4'});
      g+=txt(pl-6,y+3,fmt(v,0),{anchor:'end'});
    });
    let path='';
    idx.forEach((v,k)=>{ if(v!=null) path+=(path?'L':'M')+X(k).toFixed(1)+' '+Y(v).toFixed(1); });
    const area=path+'L'+X(idx.length-1).toFixed(1)+' '+(pt+ph)+'L'+X(0).toFixed(1)+' '+(pt+ph)+'Z';
    g+='<path d="'+area+'" fill="rgba(42,102,246,.10)" stroke="none"/>';
    // 沪深300 画在面积填充之上、蓝色指数线之下：压不住主线的读数，也看得清
    if(hsOk){
      let hp='';
      hs.forEach((v,k)=>{ if(v!=null) hp+=(hp?'L':'M')+X(k).toFixed(1)+' '+Yh(v).toFixed(1); });
      g+='<path d="'+hp+'" fill="none" stroke="#738196" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" opacity=".92"/>';
      [hLo0,(hLo0+hHi0)/2,hHi0].forEach(function(v){
        g+=txt(pl+pw+7,Yh(v)+3,fmt(v,0),{anchor:'start',size:9,fill:'#738196'});
      });
      g+=txt(pl+pw+7,pt-5,'沪深300',{anchor:'start',size:9,fill:'#738196'});
      const hLastK=hs.length-1;
      for(let k=hLastK;k>=0;k--){ if(hs[k]!=null){
        g+='<circle cx="'+X(k).toFixed(1)+'" cy="'+Yh(hs[k]).toFixed(1)+'" r="2.6" fill="#738196" stroke="#fff" stroke-width="1.2"><title>'+d[k]+' 沪深300 收盘 '+fmt(hs[k],1)+'</title></circle>';
        break; } }
    }
    g+='<path d="'+path+'" fill="none" stroke="#2A66F6" stroke-width="2.2"/>';
    if(100>=lo && 100<=hi){
      const y100=Y(100);
      g+=line(pl,y100,pl+pw,y100,{stroke:'#D7E0EC',dash:'4 4'});
      // 标签默认贴线上方；与右轴任一数字纵向间距 <11px 就往上挪，避免两组数字连成一片
      let ly=y100-4, moved=false;
      for(let t=0;t<5;t++){
        if(!hTickYs.some(function(y){ return Math.abs(ly-y)<11; })) break;
        ly=y100-17-13*t; moved=true;
        if(ly<pt+9) break;
      }
      if(moved && hTickYs.some(function(y){ return Math.abs(ly-y)<11; })) ly=y100+13;
      g+=txt(pl+pw,ly,'基期 100',{size:9,anchor:'end'});
    }
    const lastK=idx.length-1, lastV=idx[lastK];
    if(lastV!=null){
      g+='<circle cx="'+X(lastK).toFixed(1)+'" cy="'+Y(lastV).toFixed(1)+'" r="3.2" fill="#2A66F6"><title>'+d[lastK]+' 指数 '+fmt(lastV,1)+'</title></circle>';
      g+=txt(X(lastK)-4,Y(lastV)-8,fmt(lastV,1),{size:10,fill:'#2A66F6',weight:700,anchor:'end'});
    }
    const lgHs=$('lgIdxHs'); if(lgHs) lgHs.style.display=hsOk?'':'none';
    [0,Math.round(idx.length/2),idx.length-1].forEach(k=>{ if(d[k]) g+=txt(X(k),pt+ph+15,d[k].slice(5),{size:9}); });
    $('chartIdx').innerHTML=svg(W,Hh,g);
    attachHover('chartIdx',{n:idx.length,pl:pl,pw:pw,pt:pt,ph:ph,mode:'line',tip:function(k){
      const iv=idx[k], tv=tot[k], hv=(hsOk?hs[k]:null);
      // 基准严格取「区间首日」当天（hs[0]），不用数组里第一个非空值：
      // 首日若没有沪深300读数，就不能声称「较区间首日」，直接给「—」。
      const hb=(hsOk?hs[0]:null);
      return '<div><b>'+d[k]+'</b></div>'
        +ctipRow('池内总份额',tv==null?'—':fmt(tv,1)+' 亿份')
        +ctipRow('加仓指数（左轴）',iv==null?'—':fmt(iv,1),iv==null?'':(iv>=100?'up':'down'))
        +ctipRow('较基准',iv==null?'—':signed(iv-100,2)+'%',iv==null?'':(iv>=100?'up':'down'))
        +ctipRow('沪深300 收盘（右轴）',hv==null?'—':fmt(hv,1))
        +ctipRow((hb==null?'沪深300（区间首日无读数）':'沪深300 较区间首日'),(hv==null||hb==null)?'—':signed((hv/hb-1)*100,2)+'%',(hv==null||hb==null)?'':((hv/hb-1)>=0?'up':'down'))
        +ctipRow('基准日',d[0]+' · '+fmt(base,1)+' 亿份');
    }});
    // 首末基准都按日期锚定：首端必须是区间首日 d[0] 当天的读数，末端取该区间最后一个有读数的交易日
    const hsBase=(hsOk&&hs[0]!=null)?hs[0]:null;
    let hsLastK=-1; if(hsOk){ for(let k=hs.length-1;k>=0;k--){ if(hs[k]!=null){ hsLastK=k; break; } } }
    const hsLast=hsLastK>=0?hs[hsLastK]:null;
    $('idxNote').textContent='基准日 '+d[0]+' 合计 '+fmt(base,1)+' 亿份 = 100；最新 '+d[d.length-1]+' 为 '+fmt(vals[vals.length-1],1)+'（'+(vals[vals.length-1]>=100?'净加仓':'净减仓')+'）。校验：(最新总份额 − 基准) ÷ 基准 = '+signed((vals[vals.length-1]/100-1)*100,2)+'%，与左图累计净申赎同源。'
      +(hsOk?(' 右轴灰线为沪深300收盘点位（指数日行情，未复权，按份额日期对齐）。'
        +((hsBase!=null&&hsLast!=null)
          ? '同期由 '+d[0]+' 的 '+fmt(hsBase,1)+' 点到 '+d[hsLastK]+' 的 '+fmt(hsLast,1)+' 点（'+signed((hsLast/hsBase-1)*100,2)+'%）；'
          : '区间首日 '+d[0]+' 没有沪深300读数，区间涨跌幅不计算；')
        +'两条线各用各的纵轴，交叉位置没有含义。'):' 未取到沪深300序列，本次只画左轴。')+t1Note();
  }
  // ---------- 算法说明：取数 → 计算 → 校验 ----------
  function algoHTML(o){
    return '<div class="arow"><b>取数</b><span>'+o.src+'</span></div>'
      +'<div class="arow"><b>计算</b><ol>'+o.steps.map(function(s){return '<li>'+s+'</li>';}).join('')+'</ol></div>'
      +(o.check?'<div class="arow"><b>校验</b><span>'+o.check+'</span></div>':'')
      +(o.limit?'<div class="arow limit"><b>边界</b><span>'+o.limit+'</span></div>':'');
  }
  function renderAlgo(){
    const P=S.preview||{}, COV=S.coverage||{}, X=S.crosscheck||{};
    const DC=S.day_curves||{slots:[],by_date:{}}, nCurve=Object.keys(DC.by_date||{}).length;
    const SP=S.shares_panel||{dates:[],total_shares_yi:[]}, cv=SP.coverage||{}, ck=SP.checks||{};
    const SRC_PW='上市基金日行情（按 6 位基金代码匹配，命中 '+(COV.da_daily_matched||0)+'/'+(COV.n_items||0)+'）';
    const RR=(SP.dates&&SP.dates.length)?panelRange():{i:0,e:0};
    const ri=RR.i, re=RR.e;
    const rbase=(SP.dates||[])[ri], rlast=(SP.dates||[])[re];
    const rbaseV=(SP.total_shares_yi||[])[ri], rlastV=(SP.total_shares_yi||[])[re];
    const rn=Math.max(0,re-ri-1);
    const flatSh=Math.round((((cv.update_check||{}).max_flat_ratio||{}).sh||0)*100);
    const flatSz=Math.round((((cv.update_check||{}).max_flat_ratio||{}).sz||0)*100);

    const mm=metrics();
    if($('algoVerdict')) $('algoVerdict').innerHTML=algoHTML({
      src:'成交额、收盘价、涨跌幅：'+SRC_PW+'；外盘/内盘：腾讯 <code>qt.gtimg.cn</code> 实时快照（上市基金日行情不含 ETF 内外盘字段）；同日成交进度：新浪 5 分钟 K <code>quotes.sina.cn</code>（覆盖近 '+nCurve+' 个交易日）。',
      steps:[
        '单只当日成交额 <code>A</code>：今日取实时快照累计额，历史日取当日全天成交额。',
        '基准 <code>B = 前 20 个交易日成交额均值（不含当日）× 同日历史进度 p</code>；历史回看和收盘后的进度为 1。',
        '<code>p</code> ＝ 该标的近 20 日「截至同一时点累计额 ÷ 全天额」的中位数，在 48 个 5 分钟时点上线性插值。',
        '池内倍数 ＝ <code>ΣA ÷ ΣB</code>，只统计有 20 日均额的标的（本次 '+(COV.core_with_base||0)+'/'+(P.core_n||0)+'）。',
        '历史日按前20日均额，净额取份额申赎近似；今日按同时点均值或20日均额，净额取主动净买入。两者共用六档：倍数缺失＝数据不足；净额为正时，≥1.8＝大概率上班了、≥1.3＝有护盘迹象；否则 ≥1.8＝放量但方向不对（净额非正）或不明确（净额缺失）、≥1.3＝成交活跃但证据不够；低于 1.3＝没看出上班迹象。'
      ],
      check:isHist() ? (state.asof+' 全天：ΣA='+fmt(mm.amt,2)+' 亿、前20日均额='+fmt(mm.base,2)+' 亿 → '+fmt(mm.ratio,3)+'×；净额覆盖 '+mm.netN+'/'+mm.core.length+'。') : (state.live
        ? ('刷新后按行情 '+liveDay()+' 重算：ΣA='+fmt(mm.amt,2)+' 亿、ΣB='+fmt(mm.baseAdj,2)+' 亿 → '+fmt(mm.ratio,3)+'×（ΣB = 20日均额 × 进度 '+fmt(mm.done*100,1)+'%）。20 日均额仍为快照口径（截至 '+S.trade_date+'），新浪交叉校验同属快照 n='+(X.n||0)+'、p95 相对偏差 '+fmt((X.p95_abs_diff||0)*100,2)+'%。')
        : ('本次 ΣA='+fmt(P.sum_amount_yi,2)+' 亿、ΣB='+fmt(P.sum_base_adj_yi,2)+' 亿 → '+fmt(P.ratio_aligned,3)+'×；未折算 '+fmt(P.ratio_unaligned,3)+'×，池内进度 '+fmt(P.progress_pool,3)+'（收盘后进度=1，两口径必然重合）。成交额另与新浪 5 分钟聚合额交叉校验 n='+(X.n||0)+'、p95 相对偏差 '+fmt((X.p95_abs_diff||0)*100,2)+'%。')),
      limit:'倍数只回答「成交是否异常放大」，不证明交易主体是平准资金；盘中进度依赖历史分时形态，尾盘集中成交会让倍数偏低。'
    });

    if($('algoBar')) $('algoBar').innerHTML=algoHTML({
      src:'上市基金日行情「成交额」，核心池 20 只 × 近 20 个交易日；今日柱与顶部结论同口径，取最近一次计算结果的当日合计。',
      steps:[
        '逐日把 20 只同一天成交额相加，缺失按 0 计，不做插补。',
        '横轴取最近 20 个交易日，右端为最新一个交易日：刷新后是行情自己的日期，未刷新时是快照日。',
        '今日柱不折算同日进度，只能看绝对量级；横向比较请用上方同时点倍数。'
      ],
      check:'核心池序列长度 '+((S.pool_series&&S.pool_series.amount_yi)?S.pool_series.amount_yi.length:0)+' 日；与日行情同表同源，无单位换算。',
      limit:'成交额受行情波动与套利活跃度影响，单日放大不等于有增量资金进场。'
    });

    if($('algoLine')) $('algoLine').innerHTML=algoHTML({
      src:'今日曲线：累计总额取当日成交额，形态取该日新浪 5 分钟 K 的同时点累计占比；基线：该日之前 20 日均额 × 该日之前有分钟数据交易日的同时点累计占比均值。',
      steps:[
        '取当日每只 ETF 的 48 根 5 分钟成交额，按时点累加成「当日实际累计」曲线。',
        '基线水平 B：该日之前 20 个交易日的成交额均值（不含当日）。',
        '基线形态 p：该日之前最多 20 个有分钟数据交易日、同一时点累计占比的均值，逐时点线性插值。',
        '逐时点 Σ(B×p) 得基线曲线；两条线同为 09:30 起点累计额，可直接比较。',
        '历史回看时水平与形态都按所选日期重算，切换日期两条线都会变；最早一个有分钟数据的日期之前没有形态样本，不画基线并在图下说明。'
      ],
      check:'Σ48 根 5 分钟额与当日全天成交额逐只核对一致（示例 510300：81.1473 亿 vs 81.147 亿）；分钟数据覆盖 '+nCurve+' 个交易日，基线形态最多取该日之前 20 个交易日。',
      limit:'更早日期无分钟数据，图内显示空状态；基线形态只用所选日期之前的分钟序列，不会引用其后的形态；新浪该接口返回的是分时额而非累计额，已按数值断言校验。联网刷新会同时更新累计总额与分时形态，曲线随当日成交一并重算。'
    });

    if($('algoNet')) $('algoNet').innerHTML=algoHTML({
      src:'交易所与基金公司披露的 ETF 流通份额（日频口径），'+(cv.n_codes||0)+' 只 × '+(cv.n_days||0)+' 个交易日（'+(cv.first||'—')+' ~ '+(cv.last||'—')+'）。',
      steps:[
        '<code>ΔS(i,t) = S(i,t) − S(i,t−1)</code>，按上证指数交易日历对齐，缺失不插补（计入顺延计数）。',
        '当日池合计 <code>Σ ΔS(i,t)</code>，正＝净申购、负＝净赎回，单位亿份。',
        '区间柱从「基准日下一交易日」起算，保证 <code>Σ柱 = 最新总份额 − 基准总份额</code>。'
      ],
      check:'日期覆盖 '+(cv.observed_sessions||0)+'/'+(cv.expected_sessions||0)+' 日、缺失 '+((cv.missing_cells!=null)?cv.missing_cells:'—')+' 个、顺延 '+(cv.filled_cells||0)+' 个、未日更 '+(cv.stale_day_count||0)+' 天；日变化合计 '+fmt(ck.sum_daily_net_yi,1)+' vs 总额差 '+fmt(ck.delta_total_yi,1)+'，残差 '+fmt(ck.residual_yi,2)+' 亿份。',
      limit:'残差是恒等式，只证明无漏行、无漂移，不证明份额源逐日更新。是否逐日更新只能间接看：同一天里，有多少只 ETF 的份额和上一交易日完全相同——如果某天这个占比过高（≥70%），说明数据源当天没更新、只是把前一天的数沿用下来。本次区间内最高的一天是沪市 '+flatSh+'%、深市 '+flatSz+'%。份额变化无法区分汇金、其他机构与个人。'
    });

    if($('algoIdx')) $('algoIdx').innerHTML=algoHTML({
      src:'左轴：日频流通份额，'+(cv.n_codes||0)+' 只加总；右轴：沪深300 指数日行情（000300.SH）收盘点位，未复权，按份额日期逐日对齐。',
      steps:[
        '每日池合计总份额 <code>T(t) = Σ S(i,t)</code>。',
        '指数 <code>= 100 × T(t) ÷ T(基准日)</code>，高于 100 为净加仓、低于 100 为净减仓。',
        '基准日＝所选区间首日（近3月/近6月/近1年切换时同步变化），不是前端写死的 100。',
        '<b>双坐标</b>：左轴是加仓指数（无量纲、基准 100），右轴是沪深300收盘点位（点）。两轴各自独立定标，<b>只看同一时段的形状与拐点先后，不要读两条线的交叉点</b>——交叉位置没有含义。',
        '沪深300 按份额面板的日期逐日取值，取不到的日期留空断点，不做前值填充或插值。'
      ],
      check:'本次基准日 '+rbase+'（'+fmt(rbaseV,1)+' 亿份）、最新 '+rlast+'（'+fmt(rlastV,1)+' 亿份），区间 '+rn+' 个交易日；最新指数 '+fmt(100*rlastV/(rbaseV||1),1)+'，反算 (最新−基准)÷基准 = '+signed((rlastV/(rbaseV||1)-1)*100,2)+'%。右轴沪深300 区间首末点位与涨跌幅见图下说明。',
      limit:'指数化只反映份额总量变化，不受净值涨跌影响；它衡量申赎，不是浮盈。沪深300 是价格指数（不含分红），与份额指数不是同一量纲，<b>两条线的相对高低、交叉点都不可解读</b>；只能说某段时间申赎与指数同向或反向。份额变化无法区分汇金、其他机构与个人。'
    });

    if($('algoEv')) $('algoEv').innerHTML=algoHTML({
      src:'中央汇金资讯中心、中国政府网要闻、证监会要闻，以及原始快照保留的历史资料。',
      steps:[
        '打开页面时检查近期发布列表，读取候选通稿，匹配汇金增持、平准基金、稳市机制等内容。',
        '新增条目按原文发布日期倒序排列并按链接去重。政策表述、解读和交易公告分别标明来源。',
        '历史条目沿用各自的公告日、报告日或报告期末。灰框是当时记录的收盘数据，新增条目不补造行情。'
      ],
      check:'来源读取不完整时会在时间轴上方提示。缓存可保留已读条目，点击原文核对。',
      limit:'自动筛选可能遗漏公告或收录相关解读。政策表态不能证明某笔买入已经发生。'
    });

    if($('algoChecks')) $('algoChecks').innerHTML=algoHTML({
      src:'日行情 '+(COV.n_items||0)+' 只，回看覆盖 '+((S.history&&S.history.dates&&S.history.dates.length)||0)+' 个交易日（'+(((S.history&&S.history.dates&&S.history.dates[0])||'—'))+' ~ '+(((S.history&&S.history.dates&&S.history.dates.slice(-1)[0])||'—'))+'，另含计算 20 日均额所需的更早窗口）；份额 '+(cv.n_codes||0)+' 只 × '+(cv.n_days||0)+' 个交易日；交易日历取上证指数日行情。',
      steps:[
        '把份额日期与交易日历逐日比对：缺日、多日、周末脏记录全部列出。',
        '检查每只 ETF 每日是否都有份额：缺失不插补，只计数并如实标注。',
        '残差自检 <code>Σ日变化 = 最新 − 首日</code>；再看同一天里有多少只 ETF 的份额与上一交易日完全相同，占比≥70% 就说明数据源当天没更新、只是沿用了前值。'
      ],
      check:'日历 '+(cv.expected_sessions||0)+' 日与份额 '+(cv.observed_sessions||0)+' 日一致；剔除周末脏记录 '+(((cv.calendar_dropped_weekend||[]).join('、'))||'0 条')+'；缺失/多余日期 '+(((cv.missing_or_extra_dates||[]).length)||0)+' 个。',
      limit:'所有自检都是数据内部一致性，不能替代基金公司公告；对外引用以公告为准。'
    });

    if($('algoTable')) $('algoTable').innerHTML=algoHTML({
      src:'规模、成交额、涨跌、份额：上市基金日行情与份额披露数据；今日净额：腾讯快照内外盘（不可达时用基金日行情净流入）；历史净额：PAIWORK 日频份额与当日收盘价；近 20 日走势：上市基金日行情；汇金持仓与占比：2025 年报前十大持有人（静态标签）+ 2025-12-31 当日流通份额。',
      steps:[
        '<code>规模＝流通份额 × 收盘价</code>（测算值，不等于基金净资产）。',
        '<code>汇金持仓占比＝汇金持仓(亿份) ÷ 2025-12-31 当日流通份额(亿份)</code>；分母取年报期末同一天，不用当前份额，否则分子是历史值、分母是当日值，占比会随规模变化漂移。',
        '<code>同时点倍数＝成交额 ÷ (20日均额 × 同日进度)</code>，单只口径与首屏一致。',
        '今日：<code>主动净买入＝(外盘−内盘)÷(外盘+内盘)×成交额</code>；腾讯行情不可达时用基金日行情净流入字段。回看：<code>申赎近似净额＝(当日份额−此前最近有份额的交易日份额)×当日收盘价÷1亿</code>。同市场至少 70% 可比较标的份额与上一日完全相同时，历史净额整日留空。'+historyNetBasis,
        '涨跌幅：长区间导出为小数、短区间为百分数，按绝对值中位数&lt;0.2 自动 ×100 归一。',
        '排序：点任意表头按该列排序，再点同一列切换升/降序；默认按「汇金持仓(25年报·亿份)」降序。分组顺序固定（重点关注在前），排序只在组内生效；空值恒排在本组末尾。只影响展示顺序，不改变任何计算。'
      ],
      check:'代码归一：行情源返回 <code>510300.SH</code>、配置为 6 位码，正则截取后匹配；日行情与份额各 '+(COV.da_daily_matched||0)+'/'+(COV.n_items||0)+'、'+(COV.da_shares_matched||0)+'/'+(COV.n_items||0)+' 命中。',
      limit:'规模为测算值，与基金净值有差异；汇金持仓(25年报)是历史标签，不代表当前持仓。'
    });
  }
  function renderChecks(){
    const P=S.shares_panel, c=P.coverage, k=P.checks;
    const card=(t,v,cls)=>'<div><div class="k">'+t+'</div><div class="v '+(cls||'')+'">'+v+'</div></div>';
    $('shareChecks').innerHTML =
      card('份额日期覆盖', c.observed_sessions+' / '+c.expected_sessions+' 日', c.calendar_match?'ok':'warn') +
      card('缺失 / 顺延单元格', c.missing_cells+' / '+c.filled_cells, c.missing_cells===0?'ok':'warn') +
      card('份额源未日更', c.stale_day_count+' 天', c.stale_day_count===0?'ok':'warn') +
      card('区间首日总份额', fmt(k.base_total_yi,1)+' 亿份') +
      card('最新总份额', fmt(k.last_total_yi,1)+' 亿份') +
      card('日变化合计 vs 总额差', signed(k.sum_daily_net_yi,1)+' vs '+signed(k.delta_total_yi,1), Math.abs(k.residual_yi)<0.1?'ok':'warn') +
      card('份额与上日完全相同占比（沪/深，区间最高单日）', (c.update_check?Math.round((c.update_check.max_flat_ratio.sh||0)*100)+'% / '+Math.round((c.update_check.max_flat_ratio.sz||0)*100)+'%':'—'), '间接侦测') +
      '<div class="flow"><b>计算链路</b>：① 每只 ETF 当日流通份额 − 上一交易日份额（日频份额，按上证指数交易日历对齐）；② 20 只加总，正=申购、负=赎回；③ 加仓指数 = 100 × 当日总份额 ÷ 区间首日总份额，切换区间时基准日同步切换；④ 自检：Σ日变化 = 最新总份额 − 首日总份额，本次残差 '+fmt(k.residual_yi,2)+' 亿份（四舍五入）。这个残差是恒等式，只能证明无漏行、无漂移，不能证明份额源逐日更新。<b>份额源有没有每天更新，只能间接看</b>：把同一天每只 ETF 的份额和上一交易日对比，统计「一模一样、完全没变」的只数占该市场有数据标的的比例——某天这个比例过高（≥70%），说明数据商当天没更新、只是沿用了前一天的数。区间内这个比例最高的一天是沪市 '+Math.round(((c.update_check&&c.update_check.max_flat_ratio.sh)||0)*100)+'%、深市 '+Math.round(((c.update_check&&c.update_check.max_flat_ratio.sz)||0)*100)+'%，均低于 70% 阈值，因此本次判为逐日更新，触发 '+c.stale_day_count+' 天。'
        + ((c.calendar_dropped_weekend&&c.calendar_dropped_weekend.length)?' 交易日历中剔除周末脏记录 '+c.calendar_dropped_weekend.join('、')+'。':'')
        + ((c.missing_or_extra_dates&&c.missing_or_extra_dates.length)?' 缺失/多余日期：'+c.missing_or_extra_dates.join('、')+'。':' 与日历无缺失、无多余日期。')
        + '</div>';
  }
  function bindRanges(){
    document.querySelectorAll('.ranges button').forEach(b=>{
      b.addEventListener('click',()=>{
        state.range=+b.dataset.r;
        document.querySelectorAll('.ranges button').forEach(x=>x.classList.toggle('on', +x.dataset.r===state.range));
        renderNet(); renderIdx(); renderAlgo();
      });
    });
  }

  function spark(hist,todayAmt,avg20){
    const vals=(hist||[]).map(x=>x[1]).concat(isHist()?[]:[todayAmt||0]);
    if(!vals.length) return '';
    const dts=(hist||[]).map(function(x){return x[0];}).concat(isHist()?[]:['今日']);
    const w=84,h=24,bw=w/vals.length,mx=Math.max.apply(null,vals)||1;
    let s='';
    vals.forEach((v,i)=>{
      const bh=Math.max(1,v/mx*h), last=i===vals.length-1;
      s+='<rect x="'+(i*bw).toFixed(1)+'" y="'+(h-bh).toFixed(1)+'" width="'+Math.max(1,bw-1.2).toFixed(1)+'" height="'+bh.toFixed(1)+'" fill="'+(last?'#F03542':'#D7E0EC')+'"/>';
    });
    const meta={d:dts,v:vals.map(function(x){return Math.round((x||0)*100)/100;}),a:avg20||null,h:isHist()};
    return '<svg class="spark spk" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" data-meta=\''+JSON.stringify(meta)+'\' role="img" aria-label="近 20 日成交额迷你走势">'+s+'</svg>';
  }
  // 表格内迷你走势同样给悬浮数据面板：委托到 tbody，只绑一次
  function bindSparkHover(){
    const tb=$('tbody'); if(!tb||tb._spk) return; tb._spk=true;
    let tip=document.getElementById('spkTip');
    if(!tip){ tip=document.createElement('div'); tip.id='spkTip'; tip.className='ctip fixed'; document.body.appendChild(tip); }
    function hide(){ tip.classList.remove('on'); }
    tb.addEventListener('mousemove',function(ev){
      const el=(ev.target&&ev.target.closest)?ev.target.closest('svg.spk'):null;
      if(!el){ hide(); return; }
      let m; try{ m=JSON.parse(el.getAttribute('data-meta')); }catch(e){ hide(); return; }
      if(!m||!m.v||!m.v.length){ hide(); return; }
      const r=el.getBoundingClientRect(), n=m.v.length;
      let i=Math.floor((ev.clientX-r.left)/(r.width/n));
      i=Math.max(0,Math.min(n-1,i));
      const v=m.v[i]||0, mx=Math.max.apply(null,m.v)||1, last=i===n-1;
      let html='<div><b>'+(m.d[i]||'')+'</b></div>'
        +ctipRow('成交额',fmt(v,2)+' 亿')
        +ctipRow('占窗口最高',fmt(mx?v/mx*100:0,1)+'%');
      if(last&&m.a) html+=ctipRow(m.h?'较20日均额':'已达成日均',fmt(v/m.a,2)+'×',v>=m.a?'up':'down');
      html+='<div class="k2">'+(last? (m.h?'历史日全天口径':(liveFull()?'当日全天累计':('截至 '+liveHHMM()+' 累计，非全天'))) : ('近 20 日窗口第 '+(i+1)+' 根'))+'</div>';
      tip.innerHTML=html; tip.classList.add('on');
      tip.style.left=Math.max(4,Math.min(window.innerWidth-tip.offsetWidth-4,ev.clientX-tip.offsetWidth/2))+'px';
      tip.style.top=Math.max(4,ev.clientY-tip.offsetHeight-12)+'px';
    });
    tb.addEventListener('mouseleave',hide);
  }
  // 「算法说明?」悬停浮层：鼠标移到问号上才显示
  function bindAlgoHover(){
    if(document._algoBound) return; document._algoBound=true;
    let cur=null, hideT=null;
    function hide(){ if(cur) cur.classList.remove('on'); cur=null; clearTimeout(hideT); }
    function place(el,trig){
      const r=trig.getBoundingClientRect();
      const w=Math.min(470, window.innerWidth-24);
      el.style.width=w+'px';
      let left=r.left; if(left+w>window.innerWidth-12) left=Math.max(12,window.innerWidth-12-w);
      el.style.left=Math.max(12,left)+'px';
      let top=r.bottom+8;
      const h=el.offsetHeight;
      if(top+h>window.innerHeight-10) top=Math.max(10, r.top-h-8);
      el.style.top=top+'px';
    }
    function open(t){
      const el=document.getElementById(t.getAttribute('data-pop'));
      if(!el) return;
      clearTimeout(hideT);
      if(cur && cur!==el) cur.classList.remove('on');
      cur=el; el.classList.add('on'); place(el,t);
    }
    function near(ev,sel){
      return (ev.target && ev.target.closest) ? ev.target.closest(sel) : null;
    }
    document.addEventListener('mouseover',function(ev){
      const t=near(ev,'.algo-q'); if(t){ open(t); return; }
      if(near(ev,'.algo-pop.on')) clearTimeout(hideT);
    });
    document.addEventListener('mouseout',function(ev){
      if(near(ev,'.algo-q')||near(ev,'.algo-pop.on')){ clearTimeout(hideT); hideT=setTimeout(hide,220); }
    });
    document.addEventListener('keydown',function(e){ if(e.key==='Escape') hide(); });
    window.addEventListener('scroll',hide,{passive:true});
  }
  function subscrCell(it){
    const mk=it.tcode.slice(0,2);
    const sus=!isHist() && S.share_integrity && S.share_integrity[mk] && S.share_integrity[mk].suspect;
    if(sus) return '<div class="sub2 warn">份额源未日更</div>';
    const v=it.subscr_net_yi;
    if(v==null) return '<div class="sub2">申赎 待积累</div>';
    return '<div class="sub2 '+cls(v)+'">申赎 '+signed(v,2)+' 亿</div>';
  }
  // 表头排序：每列表头可点；再点同一列切换升/降序。分组顺序（重点关注在前）不受影响。
  function sortVal(it,k){
    const ratio=it=>{ const p=progressOf(it), b=it.avg20_yi; return (b&&p)?it.amount_yi/(b*p):null; };
    switch(k){
      case 'name': return it.name||'';
      case 'index': return it.index||'';
      case 'mktcap': return it.mktcap_yi;
      case 'amount': return it.amount_yi;
      case 'ratio': return ratio(it);
      case 'net': return it.net_yi;
      case 'pct': return it.pct;
      case 'shares': return it.shares_yi;
      case 'hist': return it.avg20_yi;
      case 'paiwork': return it.paiwork_yi ? it.paiwork_yi : null;
      case 'paiworkpct': return it.paiwork_pct==null ? null : it.paiwork_pct;
      default: return null;
    }
  }
  function tableCompare(a,b){
    if(a.group!==b.group) return a.group==='core'?-1:1;
    const d=state.sortDir, A=sortVal(a,state.sortKey), B=sortVal(b,state.sortKey);
    const na=(A==null||A===''||(typeof A==='number'&&isNaN(A)));
    const nb=(B==null||B===''||(typeof B==='number'&&isNaN(B)));
    if(na&&nb) return (b.mktcap_yi||0)-(a.mktcap_yi||0);
    if(na) return 1;
    if(nb) return -1;
    if(typeof A==='string') return d*String(A).localeCompare(String(B),'zh-Hans-CN');
    return d*(A-B);
  }
  function renderSortMarks(){
    document.querySelectorAll('thead th.sortable').forEach(th=>{
      const on=th.dataset.key===state.sortKey;
      th.classList.toggle('on',on);
      const ar=th.querySelector('.ar');
      if(ar) ar.textContent = on ? (state.sortDir===1?'▲':'▼') : '⇅';
      th.title = on ? '当前按此列'+(state.sortDir===1?'升序':'降序')+'，点击切换' : '点击按此列排序';
    });
  }
  function renderTable(){
    const ratio=it=>{ const p=progressOf(it), b=it.avg20_yi; return (b&&p)?it.amount_yi/(b*p):null; };
    let list=activeItems().slice().sort(tableCompare);

    let html='', lastGroup='';
    list.forEach(it=>{
      if(it.group!==lastGroup){
        lastGroup=it.group;
        const label=it.group==='core'
          ? 'GJD 重点关注 · 2025年报最后一次实名披露（此后停止披露）'
          : '扩展观察 · 2025 年报未进入汇金持仓名单（名单已停止更新）';
        const n=list.filter(x=>x.group===it.group).length;
        html+='<tr class="grouphead"><td colspan="11">'+label+'<span class="cnt">'+n+' 只</span></td></tr>';
      }
      const p=progressOf(it), r=ratio(it);
      const rCls=r>=1.8?'up':(r>=1.3?'':'muted');
      const hb=Math.min(100,(r||0)/3*100);
      const live=(!isHist()&&(S.align||state.live));
      const netTx = it.net_yi==null
        ? (it.net_status==='shares_stale' ? '<span class="muted" title="份额源未日更">—</span>' : '<span class="muted">—</span>')
        : signed(it.net_yi,2);
      html+='<tr>'+
        '<td><div class="name">'+it.name+'<span class="chip '+it.group+'">'+(it.group==='core'?'GJD':'观察')+'</span></div><div class="code num">'+it.code+'</div></td>'+
        '<td class="muted">'+it.index+'</td>'+
        '<td class="num">'+fmt(it.mktcap_yi,1)+'</td>'+
        '<td class="num" style="font-weight:700">'+fmt(it.amount_yi,2)+(live?'<div class="sub2">'+(state.live?(liveFull()?'全天':'截至 '+liveHHMM()):'截至 '+S.snapshot_time.slice(11))+'</div>':'')+'</td>'+
        '<td><div class="ratio num '+rCls+'">'+(r==null?'—':fmt(r,2))+'<b>×</b></div>'+(live?'<div class="sub2">已达成日均 '+fmt(it.ratio_raw,2)+'×</div>':'')+'<div class="mini"><span style="width:'+hb.toFixed(1)+'%"></span></div></td>'+
        '<td class="num '+cls(it.net_yi)+'" style="font-weight:700">'+netTx+'</td>'+
        '<td class="num '+cls(it.pct)+'" style="font-weight:700">'+signed(it.pct,2)+'%</td>'+
        '<td><div class="num">'+fmt(it.shares_yi,1)+'</div>'+(isHist()?'':subscrCell(it))+'</td>'+
        '<td>'+spark(it.hist,it.amount_yi,it.avg20_yi)+'</td>'+
        '<td class="num '+(it.paiwork_yi?'':'muted')+'">'+(it.paiwork_yi?fmt(it.paiwork_yi,1):'—')+'</td>'+
        '<td class="num '+(it.paiwork_pct==null?'muted':'')+'" style="font-weight:700">'+(it.paiwork_pct==null?'—':fmt(it.paiwork_pct,2)+'%')+(it.paiwork_pct==null?'':'<div class="sub2 muted" title="分母＝2025-12-31 该 ETF 流通份额（年报期末，固定值，非当前份额）">'+fmt(it.paiwork_share_yi,1)+' 亿份(25年末)</div>')+'</td>'+
      '</tr>';
    });
    const m=metrics();
    html+='<tr class="total"><td>GJD 合计</td><td class="muted">'+m.core.length+' 只</td><td class="muted">—</td>'+
      '<td class="num">'+fmt(m.amt,2)+'</td><td class="num up">'+(m.ratio==null?'—':fmt(m.ratio,2)+'×')+'</td>'+
      '<td class="num '+(m.net==null?'muted':cls(m.net))+'">'+(m.net==null?'—':signed(m.net,2))+'</td><td colspan="5" class="muted" style="text-align:right">合计口径与上方判断一致</td></tr>';
    $('tbody').innerHTML=html;
    renderSortMarks();
  }

  // 标题行右侧：数据截至日（随历史回看切换）
  function renderAsOf(){
    const el=$('asofBig'); if(!el) return;
    const hist=isHist();
    const d=hist?state.asof:liveDay();
    const tail=hist?'':(state.live?(liveFull()?' · 收盘':' · 行情 '+liveHHMM()):(S.mode==='close'?' · 收盘':''));
    el.className='asof'+(hist?' hist':'');
    el.innerHTML='<span class="k">数据截至</span>'+d+tail+
      (S.stale&&!hist?' <span style="color:var(--amber)">· 非今日快照</span>':'');
  }
  function renderStatus(){
    const ni=nowInfo();
    const b=$('badge'), t=$('badgeText');
    renderAsOf();
    if(isHist()){
      b.className='badge hist'; t.textContent='历史复盘 · '+state.asof;
      $('stamp').textContent='全天口径 · 申赎近似 · 区间 '+S.history.dates[0]+' 至 '+S.history.dates[S.history.dates.length-1];
      $('refresh').disabled=true;
      return;
    }
    $('refresh').disabled=state.refreshing;
    const lo=$('asofLive');
    if(lo) lo.textContent = (S.stale||liveDay()<todayISO()?'最新 · ':'今日 · ')+(state.live?(liveDay()+((liveFull()?' 收盘':' '+liveHHMM()))):S.snapshot_time.slice(11))+'（最近一次）';
    const old=liveDay()<todayISO();
    const fresh=state.status==='fresh';
    b.className='badge '+(state.status==='failed'?'warn':fresh&&!old?'live':'');
    t.textContent=state.refreshing?'正在获取最新行情…':state.status==='failed'?'刷新失败 · 保留上次数据':
      !fresh?'已载入快照':old?'最近交易日':liveFull()?'收盘行情':ni.lunch?'午间休市':'行情已更新';
    $('stamp').textContent='行情 '+liveDay()+' '+liveHHMM()+' · '+(S.localNote?'获取于 ':'快照生成于 ')+S.generated_at
      +(S.localNote?' · '+S.localNote:'');
  }

  // ---------- 汇金出手时间轴：每条都带可点开的原文 ----------
  // date 是「能被看到」的日期，basis 说明这个日期属于哪种口径（报告期末 / 公告日），两者不能混用
  const EV_DEF=[
    {date:'2013-06-30', basis:'报告期末', title:'首次现身',
     px:{d:'2013-06-28', tag:'期末前一交易日', sh:1.50, hs:1.85, etf:1.83, amt:11.03,
         shc:1979.21, hsc:2200.64, etfc:2.228},
     desc:'华泰柏瑞沪深300ETF 半年报显示，中央汇金成为该基金第一大持有人，持有 8.07 亿份、占上市总份额 11.30%；2012 年报里还没有汇金的身影。这是汇金第一次在宽基 ETF 的持有人名单里被看到。',
     src:[{t:'中国经济网（2013-08-24）：首批基金半年报亮相，汇金大举买入蓝筹ETF',
           u:'http://finance.ce.cn/rolling/201308/24/t20130824_1252123.shtml'}]},
    {date:'2015-07-05', basis:'公告日', title:'救市买入',
     px:{d:'2015-07-06', tag:'公告后首个交易日', sh:2.41, hs:2.90, etf:2.70, amt:199.12,
         shc:3775.91, hsc:3998.54, etfc:4.025},
     desc:'中央汇金官网公告：已于近期在二级市场买入交易型开放式指数基金（ETF），并将继续相关市场操作。这是汇金第一次以公告形式确认买入 ETF。',
     src:[{t:'中国新闻网（2015-07-05）：中央汇金公告已在二级市场买入ETF',
           u:'http://www.chinanews.com.cn/m/cj/2015/07-05/7385504.shtml'},
          {t:'经济参考报（2015-07-05）：汇金已买入ETF并将继续操作',
           u:'http://www.jjckb.cn/2015-07/05/content_553489.htm'}]},
    {date:'2023-10-23', basis:'公告日', title:'增持 ETF',
     px:{d:'2023-10-23', tag:'公告当日', sh:-1.47, hs:-1.04, etf:-1.06, amt:95.92,
         shc:2939.29, hsc:3474.24, etfc:3.544},
     desc:'汇金公告「今日买入交易型开放式指数基金（ETF），并将在未来继续增持」。当日尾盘宽基集体放量：华泰柏瑞沪深300ETF 最后半小时成交 56.81 亿元；易方达沪深300ETF 收盘溢价 1.13%。指数当日仍在下跌，即放量与买盘同时发生在下跌日。',
     src:[{t:'新华网（2023-10-23）：中央汇金公司公告买入ETF',
           u:'http://www.xinhuanet.com/2023-10/23/c_1129933214.htm'},
          {t:'财联社（2023-10-23）：汇金再度出手，基金公司一线解读',
           u:'https://www.cls.cn/detail/1493294'}]},
    {date:'2024-02-06', basis:'公告日', title:'扩大范围',
     px:{d:'2024-02-06', tag:'公告当日', sh:3.23, hs:3.48, etf:3.21, amt:65.63,
         shc:2789.49, hsc:3311.69, etfc:3.311},
     desc:'汇金公告：充分认可当前 A 股市场配置价值，已于近日扩大 ETF 增持范围，并将持续加大增持力度、扩大增持规模。同日证监会就汇金增持答记者问，表示将为其入市操作创造更便利的条件。',
     src:[{t:'央广网（2024-02-06）：中央汇金扩大ETF增持范围并将持续加力',
           u:'https://www.cnr.cn/ziben/yw/20240206/t20240206_526586398.shtml'},
          {t:'证券时报（2024-02-06）：证监会将协调引导机构更大力度入市',
           u:'https://www.stcn.com/article/detail/1116863.html'}]},
    {date:'2025-04-07', basis:'公告日', title:'三路同步',
     px:{d:'2025-04-07', tag:'公告当日', sh:-7.34, hs:-7.05, etf:-6.67, amt:243.15,
         shc:3096.58, hsc:3589.44, etfc:3.695},
     desc:'汇金盘中公告已再次增持 ETF、未来将继续增持；同日中国诚通、中国国新也公告增持 ETF 和央企股票。4 月 8 日央行表态坚定支持汇金加大力度增持指数基金、必要时提供充足再贷款支持。',
     src:[{t:'证券时报（2025-04-08）：中央汇金已再次增持ETF 未来将继续增持',
           u:'https://www.stcn.com/article/detail/1645245.html'},
          {t:'中国金融信息网（2025-04-08）：汇金答记者问全文',
           u:'https://www.cnfin.com/yw-lb/detail/20250408/4213212_1.html'}]},
    {date:'2026-03-31', basis:'报告期末', title:'宽基退坡',
     px:{d:'2026-03-31', tag:'报告期末当日', sh:-0.80, hs:-0.93, etf:-0.82, amt:23.85,
         shc:3891.86, hsc:4450.05, etfc:4.463},
     desc:'2025 年报显示中央汇金资管、中央汇金投资分别持有该基金 378.58 亿份、356.55 亿份，合计 735.13 亿份，占上市总份额 42.62%、40.14%。到 2026-03-31，该基金总份额从 888.30 亿份降到 448.29 亿份（减少 440.01 亿份）；一季报里已无单一投资者持有比例超 20%，汇金系持仓因此降到披露线下，具体份额一季报并不披露。口径提醒：总份额的减少不等于汇金减持量，其他持有人同期也在赎回，两者不能相减。媒体据一季报估算，12 只核心宽基合计至少减持超 1600 亿份、宽基 ETF 年内净赎回超 1.17 万亿元，均为测算而非官方披露。',
     src:[{t:'第一财经（2026-04-02）：1.53 万亿元 ETF 调仓拆解，GJD 进退之间有何玄机',
           u:'https://www.yicai.com/news/103117379.html'},
          {t:'华尔街见闻（2026-04-23）：一季度 GJD 减持详情，沪深300ETF华泰柏瑞减仓近半',
           u:'https://finance.sina.com.cn/roll/2026-04-23/doc-inhvmvzq3828372.shtml'}]},
    {date:'2026-06-30', basis:'报告期末', title:'份额低点',
     px:{d:'2026-06-30', tag:'报告期末当日', sh:0.50, hs:1.07, etf:1.21, amt:101.43,
         shc:4094.40, hsc:4979.43, etfc:5.019},
     desc:'基金中报披露，报告期末基金份额总额 189.15 亿份，比 2025 年末的 888.30 亿份少了 699.15 亿份；二季度单季赎回 320.41 亿份、申购 61.27 亿份，净赎回 259.14 亿份。这是 2025 年末以来最低的一个报告期末，日频份额的最低点还更晚一点，出现在 2026-07-06 的 168.21 亿份，之后转为回升。',
     src:[{t:'上交所（2026-08-29）：华泰柏瑞沪深300ETF 2026 年中期报告（期末份额 18,914,887,690 份）',
           u:'https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-08-29/510300_20260829_2Q86.pdf'},
          {t:'财经网（2026-07-21）：华泰柏瑞沪深300ETF 二季报，赎回 320.41 亿份、申购 61.27 亿份',
           u:'https://news.qq.com/rain/a/20260721A06JL100'}]},
    {date:'2026-09-30', basis:'报告期末', title:'回补',
     px:{d:'2026-09-30', tag:'报告期末当日', sh:0.31, hs:0.29, etf:0.36, amt:21.96,
         shc:3842.19, hsc:4357.62, etfc:4.432},
     desc:'三季报显示，报告期末基金份额回升到 241.20 亿份，比 6 月末的 189.15 亿份增加 52.05 亿份（+27.5%），单季申购 201.07 亿份、赎回 149.02 亿份。这里要说清一处口径：市场上「汇金系 ETF 市值回到 1.55 万亿」的说法，公开渠道目前只能查到 2025 年三季度末的同口径数字，2026 年三季度末没有同口径披露，所以这条只按可核实的份额回升记录，不搬用那个市值。同期宽基 ETF 由净流出转为净流入，近 20 个交易日净流入超 2300 亿元。',
     src:[{t:'上海证券报（2026-10-23）：宽基 ETF 逆势吸金',
           u:'http://www.cnfin.com/gs-lb/detail/20261023/4485244_1.html'},
          {t:'央广网（2026-10-24）：资金借道宽基 ETF 逆势布局，近 20 个交易日净流入超 2300 亿元',
           u:'https://www.cnr.cn/jingji/gundong/20261024/t20261024_527851719.shtml'}]},
    {date:'2026-11-03', basis:'国务院报告日', title:'写入国务院报告',
     px:{d:'2026-11-03', tag:'报告当日', sh:-0.82, hs:-0.20, etf:0.17, amt:190.07,
         shc:3608.10, hsc:4008.87, etfc:4.092},
     desc:'中国人民银行行长潘功胜受国务院委托，向十四届全国人大常委会第二十五次会议作《国务院关于金融工作情况的报告》，报告提出「实施好支持资本市场的货币政策工具，支持中央汇金公司发挥类平准基金作用，拓宽中长期资金来源、渠道和入市方式，巩固完善资本市场稳市机制」。中国人大网 11 月 5 日发布报告全文。当日 510300 收盘 4.092 元、成交 190.07 亿元，上证 −0.82%、沪深300 −0.20%，指数收跌而 ETF 收涨。',
     src:[{t:'中国政府网（2026-11-03）：十四届全国人大常委会第二十五次会议举行第二次全体会议',
           u:'https://www.gov.cn/yaowen/liebiao/202611/content_7084928.htm'},
          {t:'证券时报（2026-11-06）：报告提出支持中央汇金发挥类平准基金作用、巩固完善稳市机制',
           u:'https://www.stcn.com/article/detail/4325145.html'}]},
    {date:'2026-11-27', basis:'国常会通稿日', title:'国常会定调',
     px:{d:'2026-11-27', tag:'公告当日', sh:3.73, hs:4.17, etf:5.13, amt:123.70,
         shc:3606.49, hsc:4063.06, etfc:4.162},
     desc:'国务院总理李强主持召开国务院常务会议，研究持续深化资本市场投融资综合改革工作，<b>通稿于当日 12:25 午间休市时段发布</b>，打破国常会多在盘后或晚间的惯例。会议提出「加力发挥『国家队』稳市作用，进一步优化中央汇金公司的类『平准基金』功能，提供充足流动性保障」。两处提法属首次：一是「国家队」首次出现在国常会新闻稿；二是「类平准基金」由此前的部委表态、金融工作报告升格进国常会专题部署。当日午后 A 股直线拉升，上证 +3.73% 站上 3600 点、沪深300 +4.17%、科创50 +15.07%（单日历史第三高），全市场成交 20,173 亿元、放量约 52%。口径提醒：通稿只给定调，<b>没有增持规模、执行时间表与标的范围</b>，与汇金自身「已买入 ETF」的公告不是同一类事件，单日大涨不等于市场底确认。',
     src:[{t:'中国政府网（2026-11-27）：李强主持召开国务院常务会议 研究持续深化资本市场投融资综合改革工作',
           u:'https://www.gov.cn/yaowen/liebiao/202611/content_7087445.htm'},
          {t:'中国政府网（2026-11-27）：国常会新部署释放明确稳市信号（新华社解读，五大信号）',
           u:'https://www.gov.cn/zhengce/202611/content_7087485.htm'},
          {t:'第一财经（2026-11-27）：国常会加力发挥「国家队」稳市作用、优化中央汇金类「平准基金」功能',
           u:'https://www.yicai.com/brief/103456880.html'}]}
  ];
  let news=mergeEvents(releases,saved(newsKey));
  let loadingNews=false;
  function escapeText(text){
    const el=document.createElement('span');
    el.textContent=text;
    return el.innerHTML;
  }
  async function refreshEvents(){
    if(loadingNews)return;
    loadingNews=true;
    const status=$('evStatus');
    status.textContent='正在核对汇金公告与政策原文…';
    try{
      const response=await fetch('/api/events',{cache:'no-store',signal:AbortSignal.timeout(36000)});
      if(!response.ok)throw Error();
      const result=await response.json();
      if(!Array.isArray(result.events)||!Array.isArray(result.failed))throw Error();
      const previous=news[0]?.url;
      news=mergeEvents(releases,result.events,news);
      save(newsKey,news);
      renderEv();
      if(previous!==news[0]?.url)$('evScroll').scrollLeft=0;
      status.textContent='检查时间 '+result.checkedAt+' · '+(result.failed.length?
        result.failed.join('、')+' 部分信息未能读取，已保留历史记录':'已检查中央汇金、中国政府网和中国证监会');
    }catch{
      status.textContent='暂时无法核对新公告，已保留已知条目。';
    }finally{
      loadingNews=false;
    }
  }
  function renderEv(){
    const box=$('evScroll'); if(!box) return;
    const additions=news.map(e=>({
      title:escapeText(e.title),date:e.date,
      basis:(e.source==='中央汇金'?'汇金发布':/解读|详解|答记者问/.test(e.title)?'政策解读':'政策动态')+' · 发布日',
      desc:escapeText(e.summary),
      src:[{u:e.url,t:escapeText(e.source)+' · 查阅原文'}]
    }));
    const list=additions.concat(EV_DEF).sort((a,b)=>b.date.localeCompare(a.date));
    box.innerHTML=list.map(function(e){
      const links=e.src.map(function(s){
        return '<a href="'+s.u+'" target="_blank" rel="noopener noreferrer">'+s.t+'</a>';
      }).join('<br>');
      return '<div class="ev-item">'
        +'<span class="ev-dot"></span>'
        +'<div class="ev-date">'+e.date+'</div>'
        +'<div class="ev-title">'+e.title+'</div>'
        +'<span class="ev-basis">'+e.basis+'</span>'
        +(e.px?('<div class="ev-px">'
          +'<span class="rl">'+e.px.d+' 收盘 · '+e.px.tag+'</span>'
          +'上证 <b class="'+cls(e.px.sh)+'">'+signed(e.px.sh,2)+'%</b>'
          +'<span class="sep">|</span>沪深300 <b class="'+cls(e.px.hs)+'">'+signed(e.px.hs,2)+'%</b>'
          +'<span class="sep">|</span>510300 <b class="'+cls(e.px.etf)+'">'+signed(e.px.etf,2)+'%</b>'
          +'<span class="sep">|</span>成交 '+fmt(e.px.amt,2)+' 亿'
          +'<span class="rl2">收盘：'+fmt(e.px.shc,2)+' / '+fmt(e.px.hsc,2)+' / '+fmt(e.px.etfc,3)+' 元（上证 / 沪深300 / 510300）· 来源 指数日行情与上市基金历史行情，未复权，可按同一天核对</span>'
          +'</div>'):'')
        +'<div class="ev-desc">'+e.desc+'</div>'
        +'<div class="ev-src"><b>报道</b>：'+links+'</div>'
        +'</div>';
    }).join('');
    if($('evCount')) $('evCount').textContent=list.length;
    if($('evHint')) $('evHint').textContent='共 '+list.length+' 条 · 从左到右由新到旧 · 可横向拖动或点按钮翻页';
    $('evNote').textContent='最新条目 '+list[0].date+'。新增信息按发布日期展示，历史节点沿用原有日期口径。自动筛选可能有遗漏，请以原文为准。政策表态不代表实际买入。';
  }
  function bindEvScroll(){
    const box=$('evScroll'); if(!box) return;
    function step(dir){ box.scrollLeft += dir*Math.max(240, box.clientWidth*0.8); }
    if($('evPrev')) $('evPrev').addEventListener('click',function(){ step(-1); });
    if($('evNext')) $('evNext').addEventListener('click',function(){ step(1); });
  }

  function renderAll(){ renderVerdict(); renderBar(); renderLine(); renderNet(); renderIdx(); renderEv(); renderChecks(); renderAlgo(); renderTable(); renderStatus(); }

  // 打开页面、从浏览器缓存恢复或主动点击时检查。行情与事件分别容错。
  async function refresh(){
    const btn=$('refresh'), msg=$('refreshMsg');
    if(!btn || state.refreshing)return;
    state.refreshing=true;
    btn.disabled=true;
    renderStatus();
    const say=text=>{if(msg && !isHist()) msg.textContent=text;};
    say('');
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(), 24000);
    try{
      btn.textContent='刷新中…';
      say('正在更新行情，请稍候…');
      let payload, next, direct=false;
      const checked=data=>{
        const result=mergeQuotes(initial,data);
        if(result.snapshot_time<S.snapshot_time || (result.snapshot_time===S.snapshot_time && result.generated_at<S.generated_at))
          throw Error('行情滞后');
        return result;
      };
      try {
        const response=await fetch('/api/quotes',{signal:controller.signal,cache:'no-store'});
        if(!response.ok) throw Error('行情服务暂不可用');
        payload=await response.json();
        next=checked(payload);
      } catch {
        say('服务器未取得最新报价，正在直连公开行情源…');
        payload=await loadQuotes(initial);
        next=checked(payload);
        direct=true;
      }
      state.status='fresh';
      save(quoteKey,payload);
      if(direct) next.localNote='浏览器直连 · '+next.localNote;
      applySnapshot(next);
      if(payload.rows.some(r=>r.hist===null||!r.today_curve.length)){
        say('行情已更新，正在补充分时和日线…');
        await supplementQuotes(payload);
        next=mergeQuotes(initial,payload);
        if(direct) next.localNote='浏览器直连 · '+next.localNote;
        save(quoteKey,payload);
        applySnapshot(next);
      }
      say('行情已更新 · '+next.generated_at.slice(11)+' 生成');
    } catch {
      state.status='failed';
      say('未取得完整且更新的报价。保留 '+S.snapshot_time+' 的行情，请稍后重试。');
    }finally{
      clearTimeout(timeout);
      state.refreshing=false;
      renderStatus();
      btn.disabled=isHist();
      btn.textContent='联网刷新行情';
    }
  }

  // ---------- 日期下拉 ----------
  function initDates(){
    const sel=$('asof');
    sel.innerHTML='';
    const o0=document.createElement('option');
    o0.value=''; o0.id='asofLive'; o0.textContent=(S.stale||liveDay()<todayISO()?'最新 · ':'今日 · ')+S.snapshot_time.slice(11)+'（最近一次）'; sel.appendChild(o0);
    S.history.dates.slice().reverse().forEach(d=>{
      if(d>=initial.trade_date) return; // 原快照当日只有盘中数据，不能用作历史收盘值。
      const o=document.createElement('option'); o.value=d; o.textContent=fmtDate(d); sel.appendChild(o);
    });
    if(sel._bound) return;
    sel._bound=true;
    sel.addEventListener('change',()=>{
      state.asof=sel.value||null;
      $('refreshMsg').textContent='';
      renderAll();
      window.scrollTo({top:0,behavior:'smooth'});
    });
  }

  // 表头点击排序：首次点按降序（大在前），再点同列切升序
  document.querySelectorAll('thead th.sortable').forEach(th=>{
    th.addEventListener('click',function(ev){
      if(ev.target.closest('.algo-q')) return;   // 点到 ①② 说明按钮时不触发排序
      const k=th.dataset.key;
      if(state.sortKey===k) state.sortDir=-state.sortDir;
      else { state.sortKey=k; state.sortDir=-1; }
      renderTable();
    });
  });
  function refreshAll(){ refresh(); refreshEvents(); }
  $('refresh').addEventListener('click',refreshAll);
  window.addEventListener('pageshow',event=>{ if(event.persisted)refreshAll(); });
  window.addEventListener('online',refreshAll);
  initDates();
  bindRanges();
  bindSparkHover();
  bindAlgoHover();
  bindEvScroll();
  renderAll();
  refreshAll();

  // 联网刷新后原地替换快照：重建下拉与全部模块，不重复绑定事件
  function applySnapshot(next){
    S = next;
    state.items = S.items.map(function(x){ return Object.assign({}, x); });
    state.cache = {};
    // 回看期间后台更新最新行情，不改变当前选中的交易日。
    // 联网刷新/定时更新后按新快照的行情日期与时点进入实时视图，日内累计模块随之即时更新
    Object.assign(state, liveFrom(S));
    initDates();
    if($('asof')) $('asof').value = state.asof||'';
    renderAll();
  };
}
startApp(startingSnapshot());
