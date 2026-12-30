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
    const storedFiles=new Map();
    window.initCloud=async()=>({
      rpc:async(name,{op,args})=>{
        if(name!=='rusich_documents')return {data:[]};
        if(op==='list'){
          if(window.failRead){window.failRead=false;return {error:{message:'offline'}};}
          return {data:structuredClone(rows)};
        }
        if(op==='create'){
          const row={...args,id:String(rows.length+1),mine:true,protected:!!args.password,locked:!!args.password};
          if(row.kind==='file')row.key=row.id;
          delete row.password;
          rows.push(row);
          return {data:{id:row.id,key:row.id}};
        }
        const item=rows.find(r=>r.id===args.id);
        if(op==='unlock')item.locked=false;
        if(op==='move')item.parent=args.parent;
        if(op==='rename')Object.assign(item,args);
        if(op==='discard')rows.splice(rows.indexOf(item),1);
        return {data:{}};
      },
      storage:{from:()=>({download:async key=>({data:storedFiles.get(key)}),upload:async (key,file)=>{
        if(!window.failUpload){storedFiles.set(key,file);return {};}
        rows.find(row=>row.id===key).pending=true;
        return {error:{message:'offline'}};
      }})}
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
  const files = doc.locator('input[type=file]:not([webkitdirectory])');
  assert.equal(await doc.locator('a[href$="demo/edit"]').getAttribute('target'),'_blank');
  await files.setInputFiles({name:'Остатки.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')});
  await doc.getByText('Остатки.xlsx').waitFor();
  const download=page.waitForEvent('download');
  await click('Остатки.xlsx');
  assert.equal((await download).suggestedFilename(),'Остатки.xlsx');
  await click('Продажи');
  assert.ok(await doc.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.DOCS_PREVIEW)await doc.screenshot({path:process.env.DOCS_PREVIEW+'/docs-'+width+'.png'});
  await doc.getByLabel('Действия — Отчёт WB').click();
  await modal.getByText('Переместить').click();
  await modal.getByText('Продажи / Планы').click();
  await doc.getByText('Отчёт WB').waitFor({state:'hidden'});
  await click('Планы');
  await doc.locator('a .sheet i').waitFor();
  await doc.getByLabel('Действия — Отчёт WB').click();
  await modal.getByText('Изменить ссылку').click();
  await modal.locator('[name=url]').fill('https://docs.google.com/spreadsheets/d/revised');
  await submit();
  await doc.locator('a[href$="revised"]').waitFor();
  await page.evaluate(()=>window.failRead=true);
  await click('+ Папка');
  await modal.locator('[name=title]').fill('Только одна');
  await submit();
  await click('Повторить обновление');
  await doc.getByText('Только одна').waitFor();
  assert.equal(await doc.getByText('Только одна').count(),1);
  await page.evaluate(()=>window.failUpload=true);
  await files.setInputFiles({name:'Прервано.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')});
  await doc.locator('.doc-pending').waitFor();
  await click('Прервано.pdf');
  await modal.getByText('Убрать незавершённую загрузку').click();
  await doc.locator('.doc-pending').waitFor({state:'detached'});
  await page.evaluate(()=>{documentsHub.clear();window.initCloud=window.fixtureCloud;showCompanyTab('calendar');});
};
