export const releases = [
  {date:'2026-12-14', title:'中国证监会党委传达学习贯彻中央经济工作会议精神',
    url:'https://www.csrc.gov.cn/csrc/c100028/c7677230/content.shtml',
    summary:'证监会提出加强稳市机制建设，支持中央汇金发挥类平准基金功能，并通过结构性货币政策工具提供流动性支持。'},
  {date:'2026-12-14',title:'中央财办有关负责同志详解2026年中央经济工作会议精神',
    url:'https://www.csrc.gov.cn/csrc/c100028/c7677394/content.shtml',
    summary:'中央财办在解读中谈到中央汇金的类平准基金功能、结构性货币政策工具和中长期资金入市。'},
  {date:'2026-12-11',title:'全国金融系统工作会议部署 2027 年重点工作',
    url:'https://www.gov.cn/yaowen/liebiao/202612/content_7088445.htm',
    summary:'会议提出健全并运用资本市场稳市机制，促进市场平稳运行。'},
  {date:'2026-12-10', title:'中央经济工作会议在北京举行',
    url:'https://www.gov.cn/yaowen/liebiao/202612/content_7088335.htm',
    summary:'会议把完善资本市场稳市机制列入工作安排，提出促进市场平稳健康发展。'},
  {date:'2026-12-07', title:'中共中央政治局会议分析研究 2027 年经济工作',
    url:'https://www.gov.cn/yaowen/liebiao/202612/content_7088062.htm',
    summary:'会议提出完善资本市场稳市机制。通稿没有给出 ETF 交易的规模或日期。'}
]
export const hosts = {
  'www.gov.cn':'中国政府网',
  'www.csrc.gov.cn':'中国证监会',
  'www.huijin-inv.cn':'中央汇金'
}

export function mergeEvents(...groups) {
  const records = new Map()
  for (const group of groups) {
    if (!Array.isArray(group)) continue
    for(const e of group) {
      try {
        const url = new URL(e.url)
        if (!Object.hasOwn(hosts,url.hostname) || url.protocol!=='https:' || url.username || url.password || url.port) continue
        if (!/^\d{4}-\d\d-\d\d$/.test(e.date) || e.date<='2026-11-27' ||
            new Date(e.date).toISOString().slice(0,10)!==e.date || typeof e.title!=='string' || !e.title.trim()) continue
        if (records.has(url.href)) continue
        records.set(url.href,{date:e.date,title:e.title.trim().slice(0,125),url:url.href,
          source:hosts[url.hostname],summary:String(e.summary||'').slice(0,180)})
      } catch { /* ignore malformed or obsolete records */ }
    }
  }
  return [...records.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,100)
}
