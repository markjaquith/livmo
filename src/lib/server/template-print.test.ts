import { expect, test } from 'bun:test';
import { printTemplate } from './template-print';

test('template printing forwards original version and values separately from substituted result', async () => {
 const content = {type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Hi {{name}}'}]}]};
 let captured: any[] = [];
 const fakePrint = async (...args: any[]) => { captured = args; return {dryRun:false,command:[],pdfPath:'fake',svgPath:'fake',stdout:'',stderr:''}; };
 const template = {id:5,kind:'template' as const,name:'Original name',text:'Hi {{name}}',fontFamily:'Helvetica',contentJson:JSON.stringify(content),createdAt:'created',updatedAt:'version-one'};
 await printTemplate(template, {name:'Ada'}, true, 2, 'Right', fakePrint);
 template.name = 'changed'; template.contentJson = ''; template.updatedAt='version-two';
 expect(captured[0].text).toBe('Hi Ada');
 expect(captured[4]).toMatchObject({name:'Original name',source:{kind:'template',id:5,updatedAt:'version-one',content,values:{name:'Ada'}}});
});
