import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createPrintHistoryRepository } from './print-history';
import { createHistoryHandlers } from './history-http';

test('history HTTP contract returns summaries, immutable detail and safe frozen artifacts', async () => {
 const db = new Database(':memory:'); const repo = createPrintHistoryRepository(db);
 const id = repo.pending({name:'Snapshot',text:'Ada',content:{type:'doc'},fitMode:'auto',quantity:1,slot:'Left',sourceKind:'label',source:{kind:'label',id:null,name:'Snapshot',content:{type:'doc'},values:{}},svg:Buffer.from('<svg/>'),pdf:Buffer.from('%PDF-original')}); repo.submitted(id);
 let printed: unknown[] = [];
 const handlers = createHistoryHandlers(async () => ({
  ...repo, artifacts() { throw new Error('HTTP must not load both artifacts'); }
 }), async (...args) => {printed=args;return {dryRun:false,command:[],pdfPath:'test',svgPath:'test',stdout:'',stderr:''};});
 const listResponse = await handlers.list(new URL('http://localhost/api/history?limit=2'));
 expect(listResponse.headers.get('Cache-Control')).toBe('private, no-store');
 expect(await listResponse.json()).toMatchObject({entries:[{id,name:'Snapshot'}]});
 const detailResponse = await handlers.detail(String(id));
 expect(detailResponse.headers.get('Cache-Control')).toBe('private, no-store');
 expect(await detailResponse.json()).toMatchObject({entry:{id,content:{type:'doc'},fitMode:'auto'}});
 const preview = await handlers.artifact(String(id),'svg');
 expect(await preview.text()).toBe('<svg/>');
 expect(preview.headers.get('Content-Type')).toBe('image/svg+xml');
 expect(preview.headers.get('Content-Security-Policy')).toContain("sandbox");
 expect(preview.headers.get('X-Content-Type-Options')).toBe('nosniff');
 expect(await (await handlers.artifact(String(id),'pdf')).text()).toBe('%PDF-original');
 const req = (body:string) => new Request('http://localhost',{method:'POST',body,headers:{'Content-Type':'application/json'}});
 expect((await handlers.print(String(id),req('{"quantity":2,"slot":"Right"}'))).status).toBe(200);
 expect(printed).toEqual([id,2,'Right',false]);
 expect((await handlers.print(String(id),req('{'))).status).toBe(400);
 for (const invalid of ['0','-1','1abc','1.5','9007199254740992','999']) {
  expect((await handlers.detail(invalid)).status).toBe(404);
  expect((await handlers.artifact(invalid,'pdf')).status).toBe(404);
 }
 expect((await handlers.remove(`${id}abc`)).status).toBe(404);
 expect((await handlers.remove(String(id))).status).toBe(204);
 expect((await handlers.detail(String(id))).status).toBe(404);
 expect((await handlers.artifact(String(id),'pdf')).status).toBe(404);
 expect((await handlers.remove(String(id))).status).toBe(404);
 expect(repo.list()).toEqual([]);
 db.close();
});
