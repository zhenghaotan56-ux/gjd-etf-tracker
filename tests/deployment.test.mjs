import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import quotes from '../api/quotes.js'
import { marketApi } from '../server/market.mjs'

test('local and deployed quote endpoints use the same read-only handler', async t => {
  marketApi({middlewares:{use(route, handler) {
    assert.equal(route,'/api/quotes')
    assert.equal(handler,quotes)
  }}})
  const server=createServer(quotes).listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/quotes',{method:'POST'})
  assert.equal(response.status,405)
  assert.equal(response.headers.get('allow'),'GET')
})
