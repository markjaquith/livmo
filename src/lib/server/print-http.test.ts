import { expect, test } from 'bun:test';
import { handlePrint } from './print-http';

test('print HTTP forwards original source metadata independently of rendered document', async () => {
 let captured: any[] = [];
 const source = {kind:'template',id:3,name:'Version One',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'{{name}}'}]}]},values:{name:'Ada'}};
 const rendered = {type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Ada'}]}]};
 const request = new Request('http://localhost/api/print',{method:'POST',body:JSON.stringify({name:'Print name',source,content:rendered,quantity:2,slot:'Right',fitMode:'none',dryRun:true})});
 const result = await handlePrint(request,new URL(request.url),async (...args:any[]) => {captured=args;return {dryRun:true,command:[],pdfPath:'test',svgPath:'test',stdout:'',stderr:''};});
 expect(result.status).toBe(200);
 expect(captured[0]).toMatchObject({text:'Ada',content:rendered,fitMode:'none'});
 expect(captured.slice(1)).toEqual([true,2,'Right',{name:'Print name',source}]);
});
