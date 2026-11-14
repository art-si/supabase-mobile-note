import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const output = '.artifacts/note-resilience'
mkdirSync(output,{recursive:true})
try {
const page = await browser.newPage({viewport:{width:393,height:852}})
const errors = []; page.on('pageerror',e=>errors.push(e.message))
let rows = [], writes = 0
await page.route('**/rest/v1/rpc/get_note_cloud_access',r=>r.fulfill({json:r.request().headers().authorization === 'Bearer assistant-token' ? 'allowed' : 'login'}))
await page.route('**/rest/v1/notes*',r=>{
 const req=r.request(), url=new URL(req.url()), id=url.searchParams.get('id')?.slice(3)
 const tag=url.searchParams.get('tags')
 if(tag) {
  assert(tag.startsWith('cs.{') && tag.endsWith('}'), 'text[] filter must use PostgreSQL array syntax')
  if(tag==='cs.{"错误测试"}') return r.fulfill({status:400,json:{code:'22P02',message:'malformed array literal'}})
 }

 if(req.method()==='POST'){
  writes++
  for(const row of req.postDataJSON()) if(!rows.some(x=>x.id===row.id)) rows.push({...row,user_id:'test-owner',content_text:row.content.replace(/<[^>]*>/g,''),updated_at:new Date().toISOString()})
  return r.fulfill({status:201})
 }
 if(req.method()==='DELETE'){rows=rows.filter(row=>row.id!==id);return r.fulfill({json:[{id}]})}
 if(req.method()==='PATCH'){const row=rows.find(row=>row.id===id);Object.assign(row,req.postDataJSON(),{updated_at:new Date().toISOString()});return r.fulfill({json:[row]})}
 return r.fulfill({json:id?rows.filter(row=>row.id===id):rows})
})
await page.addInitScript(()=>{
 const save=(k,v)=>localStorage.setItem(k,JSON.stringify({type:typeof v,data:v}))
 save('note-storage-mode','cloud')
 save('note-session',JSON.stringify({access_token:'assistant-token',refresh_token:'refresh',expires_at:Date.now()/1000+3600,user:{id:'test-owner'}}))
})
await page.goto('http://localhost:5173')
await page.locator('.tl-strip').waitFor()
const report = await page.evaluate(async()=>{
 const api=await import('/src/api/notes.ts')
 const {useAuthStore}=await import('/src/stores/auth.ts')
 const auth=useAuthStore();await auth.requireCloudAccess()
 api.syncState.online=false
 const note=await api.createNote(auth.token,{content:'<p>离线奶量 180</p>',mood:'calm',images:[],tags:['喂奶']})
 if(api.pendingNotes().length!==1)throw new Error('durable queue missing')
 await api.updateNote(auth.token,auth.user.id,note.id,{...note,content:'<p>离线奶量 200</p>'})
 return {id:note.id,pending:api.pendingNotes().length,history:api.noteArchive().length}
})
assert.equal(report.pending,1);assert.equal(report.history,1);assert.equal(writes,0)
await page.reload();await page.locator('.tl-strip').waitFor()
await page.evaluate(async()=>{
 const api=await import('/src/api/notes.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 api.syncState.online=true;await api.syncNotes(useAuthStore().token)
})
assert.equal(rows.length,1);assert.equal(writes,1)
const outcome=await page.evaluate(async id=>{
 const api=await import('/src/api/notes.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 const a=useAuthStore()
 await api.deleteNote(a.token,a.user.id,id);await api.syncNotes(a.token)
 const entry=api.noteArchive().find(row=>row.kind==='deleted')
 if(!entry)throw new Error('trash missing')
 await api.restoreArchived(entry.at,a.token);await api.syncNotes(a.token)
 return {pending:api.pendingNotes().length,exists:api.cachedNotes().some(row=>row.id===id)}
},report.id)
assert.equal(outcome.pending,0);assert(outcome.exists);assert.equal(rows.length,1)
// An edit from another device must not be overwritten by an older offline revision.
await page.evaluate(async id => {
 const api=await import('/src/api/notes.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 api.syncState.online=false
 const note=api.cachedNotes().find(row=>row.id===id)
 await api.updateNote(useAuthStore().token,'test-owner',id,{...note,content:'<p>本机版本</p>'})
},report.id)
rows[0].content='<p>另一台设备的版本</p>';rows[0].updated_at='2030-01-01T00:00:00Z'
await page.evaluate(async()=>{
 const api=await import('/src/api/notes.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 api.syncState.online=true;await api.syncNotes(useAuthStore().token)
 if(!api.pendingNotes()[0]?.conflict)throw new Error('conflict was not detected')
 api.keepConflictAsCopy(api.pendingNotes()[0].revision)
 await api.syncNotes(useAuthStore().token)
})
assert.equal(rows.length,2);assert.equal(rows[0].content,'<p>另一台设备的版本</p>')
// Photos selected offline survive a reload and upload once with the queued note.
await page.route('**/storage/v1/object/note-images/**',r=>r.fulfill({status:200,json:{Key:'ok'}}))
const photoId = await page.evaluate(async()=>{
 const api=await import('/src/api/notes.ts'),media=await import('/src/api/localNoteImages.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 api.syncState.online=false
 const path=await media.saveLocalNoteImage('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhCYAAAAASUVORK5CYII=')
 const note=await api.createNote(useAuthStore().token,{content:'<p>离线图片</p>',mood:'calm',tags:[],images:[path]})
 return note.id
})
await page.reload();await page.locator('.tl-strip').waitFor()
await page.evaluate(async()=>{
 const api=await import('/src/api/notes.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 api.syncState.online=true;await api.syncNotes(useAuthStore().token)
 if(api.pendingNotes().length)throw new Error(api.syncState.error)
})
assert(rows.find(row=>row.id===photoId).images[0].startsWith('test-owner/'))
await page.reload();await page.locator('.tl-strip').waitFor()
await page.getByLabel('搜索笔记').click()
await page.getByLabel('日期与标签').click()
await page.locator('.filters__input input').fill('喂奶')
await page.getByLabel('选择开始日期').click()
await page.locator('.cal__grid').waitFor()
await page.screenshot({path:output+'/calendar.png'})
await page.getByLabel('关闭面板').last().click()
await page.getByRole('dialog',{name:'选择要查看的日期'}).last().waitFor({state:'hidden'})
await page.screenshot({path:output+'/filters.png'})
await page.getByText('查看记录',{exact:true}).click()
await page.locator('.note-sheet__panel').waitFor({state:'hidden'})
await page.getByLabel('日期与标签').click()
await page.locator('.filters__input input').fill('错误测试')
await page.getByText('查看记录',{exact:true}).click()
await page.getByText('筛选未完成，请重试',{exact:true}).waitFor()
assert.equal(await page.getByText('加载失败',{exact:true}).count(),0)
assert.equal(await page.getByText('malformed array literal',{exact:true}).count(),0)
await page.locator('.filters__input input').fill('喂奶')
await page.getByText('查看记录',{exact:true}).click()
await page.locator('.note-sheet__panel').waitFor({state:'hidden'})
await page.getByLabel('写一条新笔记').click()
await page.locator('.ql-editor').waitFor();await page.waitForTimeout(400)
await page.locator('.editor-quick-start uni-button').first().click()
await page.locator('.template__field input').fill('180')
await page.screenshot({path:output+'/template.png'})
await page.getByText('插入记录',{exact:true}).click()
await page.locator('.ql-editor').getByText(/180/).waitFor()
await page.getByLabel('取消编辑').click()
await page.locator('.note-action-sheet__row--danger').click()
await page.locator('.note-tabbar__item').last().click()
await page.waitForTimeout(450)
await page.screenshot({path:output+'/settings.png',fullPage:true})
await page.locator('.mine-data-row').filter({hasText:'回收站与编辑历史'}).click()
await page.locator('.archive__tabs uni-button').last().click()
await page.screenshot({path:output+'/archive.png'})
await page.locator('.archive__manage uni-button').first().click()
await page.locator('.archive__item[role="checkbox"]').first().click()
assert.equal(await page.locator('.archive__item[aria-checked="true"]').count(),1)
await page.locator('.archive__item[role="checkbox"]').first().press('Space')
assert.equal(await page.locator('.archive__item[aria-checked="true"]').count(),0)
await page.locator('.archive__manage uni-button').filter({hasText:'全选'}).click()
await page.screenshot({path:output+'/archive-selected.png'})
await page.locator('.archive__manage uni-button').last().click()
await page.locator('.note-action-sheet__row--danger').click()
await page.getByText('这里暂时没有记录',{exact:true}).waitFor()
await page.getByRole('dialog', {name:/彻底删除/}).waitFor({state:'hidden'})
await page.getByRole('dialog',{name:'记录保护'}).getByLabel('关闭面板').click()
await page.locator('.note-sheet__panel').waitFor({state:'hidden'})
for (const width of [320,430]) {
 await page.setViewportSize({width,height:852})
 await page.emulateMedia({colorScheme:width===430?'dark':'light'})
 await page.screenshot({path:output+'/settings-'+width+'.png',fullPage:true})
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
}

await page.route('**/storage/v1/object/note-images',r=>r.fulfill({json:[]}))
const purgedPhoto = await page.evaluate(async id=>{
 const api=await import('/src/api/notes.ts'),media=await import('/src/api/localNoteImages.ts'),{useAuthStore}=await import('/src/stores/auth.ts')
 const auth=useAuthStore(),note=api.cachedNotes().find(row=>row.id===id)
 const localPath=api.cachedMedia(auth.user.id)[note.images[0]]
 await api.deleteNote(auth.token,auth.user.id,id);await api.syncNotes(auth.token)
 const deleted=api.noteArchive().find(row=>row.kind==='deleted' && row.note.id===id)
 await api.purgeArchive([deleted.at],auth.token,auth.user.id)
 let imageRemoved=false
 try{imageRemoved=!(await media.resolveLocalNoteImage(localPath))}catch{imageRemoved=true}
 return {archiveRemoved:!api.noteArchive().some(row=>row.note.id===id),imageRemoved}
},photoId)
assert(purgedPhoto.archiveRemoved && purgedPhoto.imageRemoved)
const revisionCheck = await page.evaluate(async()=>{
 const api=await import('/src/api/notes.ts')
 return api.noteArchive().filter(row=>row.kind==='revision').length
})
assert.equal(revisionCheck,0)
assert.deepEqual(errors,[])
console.log('Passed offline save/update and image, restart, retry, conflict copy, trash/restore, bulk purge and attachment cleanup, filters and templates')
} finally {await browser.close()}
