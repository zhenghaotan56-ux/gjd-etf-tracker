import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releases,mergeEvents } from '../src/events.js'
import { huijinList, articles, matchArticle } from '../server/events.mjs'

const origin='https://www.gov.cn'
const link=origin+'/yaowen/liebiao/202612/content_7088335.htm'
const item={date:'2026-12-10',title:'中央经济工作会议在北京举行',url:link}

test('new sources are deduplicated and sorted without accepting untrusted links',()=>{
  const list=mergeEvents(releases,[item, {...item,url:'javascript:alert(1)'},{...item,url:origin+'.example/'},
    {...item,url:origin+'/other',date:'2026-11-26'},{...item,date:'2026-02-31',url:origin+'/bad-day'}])
  assert.equal(list.length,5)
  assert.equal(list[0].date,'2026-12-14')
  assert.equal(list.at(-1).date,'2026-12-07')
})
test('announcement list reads issuer dates and excludes irrelevant notices',()=>{
  const block=(title,id)=>'<div class="infor-list-item clearfix"><span class="day">07</span><span class="year">2026.12</span><h1>'+title+'</h1><p>公司公告</p><a href="/huijin-inv/news/'+id+'.shtml">查看</a></div>'
  const html='<div class="infor-list-con">'+block('增持ETF公告',1)+block('迁址公告',2)+'</div>'
  const events=huijinList(html,'https://www.huijin-inv.cn/')
  assert.equal(events.length,1)
  assert.equal(events[0].date,'2026-12-07')
  assert.equal(events[0].url,'https://www.huijin-inv.cn/huijin-inv/news/1.shtml')
  assert.throws(()=>huijinList('Service unavailable'))
})
test('filter actual articles and ignore unrelated news, video and comments',()=>{
  const row={TITLE:item.title,URL:link,DOCRELPUBTIME:item.date}
  const data=JSON.stringify([row,{...row,TITLE:'【视频】'+row.TITLE},{...row,TITLE:'新华时评 '+row.TITLE}])
  assert.deepEqual(articles(origin,data),[item])
  assert.equal(matchArticle(item,'<p>审议其他议题。</p>'),undefined)
  assert.equal(matchArticle(item,'<p>健全资本市场<span>稳市</span>机制。</p>').date,item.date)
})
test('CSRC entries take their publication date from the actual release',()=>{
  const [news]=articles('https://www.csrc.gov.cn','<a href="/csrc/c100028/c7677230/content.shtml">证监会要闻</a>')
  const article='<meta name="PubDate" content="2026-12-14 17:24:56"/><p>发挥中央汇金公司类平准基金功能。</p>'
  assert.equal(matchArticle(news,article).date,'2026-12-14')
})
