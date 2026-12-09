import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
const root = new URL('../', import.meta.url)
const read = p => readFile(new URL(p, root),'utf8')
const routes = [
  ['authorCharacterRelationshipsRoutes','src/routes/authorCharacterRelationships.routes.js','/api/author-character-relationships'],
  ['readerCharacterRelationshipsRoutes','src/routes/readerCharacterRelationships.routes.js','/api/reader-character-relationships'],
]
test('both relationship routers imported and mounted exactly once in server.js', async () => {
  const server = await read('server.js')
  for (const [name,path,mount] of routes) {
    await access(new URL(path,root))
    const lines = server.split(/\r?\n/).map(x=>x.trim().replace(/;$/,''))
    assert.equal(lines.filter(x=>x===`import ${name} from './${path}'`).length,1,`Missing or duplicate import: ${name}`)
    assert.equal(lines.filter(x=>x===`app.use('${mount}', ${name})`).length,1,`Missing or duplicate mount: ${mount}`)
    assert.ok(server.indexOf(`app.use('${mount}', ${name})`) > server.indexOf('app.use(express.json('),'Mount must be after JSON middleware')
  }
})
test('local relationship route/service imports resolve with exact extensions', async () => {
  const files = [...routes.map(r=>r[1]),...['policy','rpc','structures.service','members.service','graph.service','purchases.service','labels.service'].map(n=>`src/services/characterRelationships/${n}.js`)]
  for (const file of files) {
    const url = new URL(file,root)
    const source = await readFile(url,'utf8')
    for (const [,specifier] of source.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]/g)) {
      await access(new URL(specifier,url), undefined)
    }
  }
})
test('owner and reader routers both require authentication and disable shared caches', async () => {
  for (const [,path] of routes) {
    const source = await read(path)
    assert.match(source,/router\.use\(ip,\s*requireUser,\s*account\)/)
    assert.match(source,/Cache-Control['"],\s*['"]private, no-store/)
  }
})
test('reader router exposes only read operations (POST graph is read-only)', async () => {
  const source=await read(routes[1][1])
  const endpoints=[...source.matchAll(/router\.(get|post|put|patch|delete)\(['"]([^'"]+)['"]/g)].map(m=>[m[1],m[2]])
  assert.deepEqual(endpoints,[['get','/characters/:characterId/maps'],['post','/structures/:id/graph']])
  assert.match(source,/readerGraph\(u,\s*r\.params\.id/)
})
