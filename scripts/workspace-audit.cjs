// Browser interaction test using an isolated workspace adapter.
module.exports=async function checkWorkspace(page,width){
  const assert=require('node:assert/strict');
  if(width>900){
    const toggle=page.locator('#navigation_toggle');
    await toggle.click();
    assert.equal(await page.locator('#workspace_navigation').evaluate(el=>el.offsetWidth),68);
    await toggle.click();
  }
  await page.evaluate(()=>{
    const rows=[];
    window.initCloud=async()=>({
      rpc:async(name,{op,args})=>{
        if(name!=='rusich_documents')return {data:[]};
        if(op==='list')return {data:structuredClone(rows)};
        if(op==='create'){
          const row={...args,id:String(rows.length+1),mine:true,protected:!!args.password,locked:!!args.password};
          delete row.password;
          rows.push(row);
          return {data:{id:row.id,key:row.id}};
        }
        const item=rows.find(r=>r.id===args.id);
        if(op==='unlock')item.locked=false;
        if(op==='move')item.parent=args.parent;
        return {data:{}};
      },
      storage:{from:()=>({upload:async()=>({})})}
    });
    showMain('company');showCompanyTab('documents');
  });
  const doc=page.locator('#company-documents'), modal=page.locator('dialog.doc-modal[open]');
  const click=name=>doc.getByText(name,{exact:true}).first().click();
  const submit=()=>modal.locator('button[type=submit]').click();
  await click('+ Папка');
  await modal.locator('[name=title]').fill('Продажи');
  await modal.locator('[name=password]').fill('localtest');
  await submit();
  await click('Продажи');
  await modal.locator('[name=password]').fill('localtest');
  await submit();
  await click('+ Папка');
  await modal.locator('[name=title]').fill('Планы');
  await submit();
  await click('+ Ссылка');
  await modal.locator('[name=title]').fill('Отчёт WB');
  await modal.locator('[name=url]').fill('https://docs.google.com/spreadsheets/d/demo/edit');
  await submit();
  await doc.locator('a .sheet i').waitFor();
  await doc.locator('input[type=file]').setInputFiles({name:'Остатки.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')});
  await doc.getByText('Остатки.xlsx').waitFor();
  assert.ok(await doc.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.DOCS_PREVIEW)await doc.screenshot({path:process.env.DOCS_PREVIEW+'/docs-'+width+'.png'});
  await doc.getByLabel('Действия — Отчёт WB').click();
  await modal.getByText('Переместить').click();
  await modal.getByText('Продажи / Планы').click();
  await doc.getByText('Отчёт WB').waitFor({state:'hidden'});
  await click('Планы');
  await doc.locator('a .sheet i').waitFor();
  await page.evaluate(()=>{documentsHub.clear();window.initCloud=window.fixtureCloud;showCompanyTab('calendar');});
};
