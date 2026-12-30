const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
 const page=await browser.newPage({viewport:{width:360,height:800}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<html></html>'}));
 await page.goto('https://rusich.test');
 await page.setContent('<div id="app_main">'+['production','service','modals'].map(v=>fs.readFileSync('src/views/'+v+'.html','utf8')).join('')+'</div>');
 for(const path of ['src/styles.css','src/workspace.css'])await page.addStyleTag({path});
 for(const name of ['domain/accounting','features/core','features/workspace-sections','features/material-appearance','features/catalog','features/batches','features/supplies','features/production-preview']) await page.addScriptTag({path:'src/'+name+'.js'});
 await page.evaluate(()=>{
   document.body.className='is-admin';
   window.getCurrentUser=()=>({id:'1',name:'Тест',role:'admin'});
   window.save=window.showToast=()=>{};
   data.materials=['wax','formomass','water','energy','metal'].map((type,i)=>({type,id:i+1,name:type,unit:['г','г','мл','кВт·ч','г'][i],stock:20,price:1}));
   data.products=[{id:1,name:'Крест',normWax:3,matWax:1,matMetal:5}];
   for(const option of document.querySelectorAll('#m_type option')){
     const select=document.getElementById('m_type');
     select.value=option.value;
     select.dispatchEvent(new Event('change'));
     const field=document.getElementById('m_density');
     if(field.required||field.disabled===['metal','wax'].includes(select.value)||field.value) throw Error('density '+select.value);
     if(!field.disabled) field.value='10';
   }
   for(const material of data.materials) {
     editMaterialAppearance(material.id);
     const visible=document.getElementById('edit_density_label').style.display!=='none';
     if(visible!==['wax','metal'].includes(material.type)) throw Error('edit density '+material.type);
     document.getElementById('material_appearance_dialog').close();
   }
   renderAllMaterialSelects();renderBatchProductSelect();
   recordProduction({title:'Контроль',items:[{productId:1,productName:'Крест',qty:3}]});
   renderBatches();
   data.cycles=[{id:2,name:'Короткий',hours:2,kw:3,matEnergy:4}];renderCycles();
   data.opokas=[{id:8,name:'Малая',matMass:2,matWater:3,mass:10,water:5}];renderOpokas();
 });
 for(const width of [320,390,1280]){
  await page.setViewportSize({width,height:820});
  await page.evaluate(()=>editProduct(1));
  if(process.env.PRODUCTION_PREVIEW && width===320) await page.screenshot({path:process.env.PRODUCTION_PREVIEW+'-editor.png'});
  assert.equal(await page.locator('#product_modal>div').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'editor '+width);
  await page.evaluate(()=>closeProductModal());
  for(const id of ['products','refs','batches','supplies']){
   const issues=await page.evaluate(id=>{
    document.querySelectorAll('.main-section,.tab').forEach(t=>t.classList.remove('active'));
    const tab=document.getElementById(id);
    tab.closest('.main-section').classList.add('active');tab.classList.add('active');
    tab.querySelectorAll('details').forEach(d=>d.open=true);
    return [tab.clientWidth,tab.scrollWidth,...Array.from(tab.querySelectorAll('.production-grid,.norm-grid,.reference-grid,.batch-plan')).filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className)];
   },id);
   if(process.env.PRODUCTION_PREVIEW && width===390) await page.screenshot({path:process.env.PRODUCTION_PREVIEW+'-'+id+'.png'});
   if(issues[0]<10||issues[1]>issues[0]+3||issues.length>2) assert.fail(JSON.stringify({width,id,issues}));
  }
 }
 assert.equal(await page.locator('[id^=s1_wax_]').inputValue(),'1');
 assert.equal(await page.locator('#edit_n_metal_mat,#n_metal_mat').count(),0);
 assert.equal(await page.locator('.batch-product').first().inputValue(),'');
 const flow=await page.evaluate(async()=>{
   const el=id=>document.getElementById(id);
   let uploads=0;
   window.initCloud=async()=>({storage:{from:()=>({
     upload:async(path,blob)=>{if(blob.type!=='image/jpeg'||!blob.size) throw Error('jpeg');uploads++;return {}},
     getPublicUrl:path=>({data:{publicUrl:'https://test.invalid/'+path}})
   })}});
   const canvas=document.createElement('canvas');
   const blob=await new Promise(r=>canvas.toBlob(r));
   const file=new File([blob],'test.png',{type:'image/png'});
   const transfer=new DataTransfer();transfer.items.add(file);
   el('p_name').value='Цепочка';el('p_article').value='Ц-1';
   el('n_wax').value='1.5';el('n_wax_mat').value='1';
   data.materials.push({id:'lace-product',name:'Шнурок',type:'consumable',unit:'шт',price:2,stock:30});
   addProductMaterial('');
   el('product_extra_materials').querySelector('select').value='lace-product';
   addProduct();
   const p=data.products[1];
   editProduct(p.id);
   if(el('edit_product_extra_materials').querySelector('select').value!=='lace-product')throw Error('Расходник не открылся в карточке');
   el('edit_p_photo_camera').files=transfer.files;
   el('edit_p_photo_camera').dispatchEvent(new Event('change'));
   closeProductModal();
   if(p.photo||uploads) throw Error('cancel uploaded');
   editProduct(p.id);
   const pasted=new DataTransfer();pasted.items.add(file);
   document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:pasted}));
   if(!productPhotos.edit_.file) throw Error(JSON.stringify([pasted.files.length,el('edit_p_photo_status').getClientRects().length,el('product_modal').parentElement.id,el('product_modal').style.display]));
   const cloud=window.initCloud;
   window.initCloud=async()=>({storage:{from:()=>({upload:async()=>({error:{statusCode:'403'}})})}});
   await saveProductFromModal();
   if(p.photo||!el('edit_p_photo_status').textContent.includes('Нет доступа')||el('product_modal').style.display!=='flex') throw Error('failed upload lost draft');
   window.initCloud=cloud;
   await saveProductFromModal();
   if(!p.photo) throw Error(el('edit_p_photo_status').textContent);
   const url=p.photo;
   editProduct(p.id);
   el('edit_p_photo_file').files=transfer.files;
   el('edit_p_photo_file').dispatchEvent(new Event('change'));
   el('edit_p_photo_reset').click();
   await saveProductFromModal();
   data.stock=[{id:'one',productName:'Цепочка',batchId:'1',remaining:3,costPerUnit:5}];
   renderSupplyStockSelect();
   return [uploads,p.photo===url,p.normWax,'matMetal' in p,document.querySelector('.supply-stock-select').value,p.extra_materials];
 });
 assert.deepEqual(flow,[1,true,1.5,false,'',[{materialId:'lace-product',perUnit:1}]]);
 await page.setViewportSize({width:320,height:820});
 const cycle=await page.evaluate(()=>{
   window.getCurrentUser=()=>({id:'1',name:'Тест',role:'admin'});
   window.renderCalendar=window.renderStock=()=>{};
   window.confirm=()=>true;
   window.alert=message=>{throw Error(message)};
   const el=id=>document.getElementById(id);
   const fill=(id,v)=>{el(id).value=v;el(id).dispatchEvent(new Event('change',{bubbles:true}))};
   fill('m_type','energy');
   if(!el('m_infinite').checked || !el('m_stock').disabled) throw Error('Energy default');
   fill('m_name','Электроэнергия');fill('m_price','5');addMaterial();
   const energy=data.materials.at(-1);
   fill('m_type','water');fill('m_name','Вода');fill('m_stock',999999);addMaterial();
   if(!data.materials.at(-1).infinite) throw Error('Legacy unlimited');
   editCycle(2);fill('c_energy_mat',energy.id);addCycle();
   editOpoka(8);fill('o_gating',1);addOpoka();
   document.querySelectorAll('.main-section,.tab').forEach(t=>t.classList.remove('active'));
   el('batches').closest('.main-section').classList.add('active');el('batches').classList.add('active');
   const b=data.batches[0],id=b.id;
   delete b.stages.production;
   for(const stage of [1,2,3,4,5,5.5,6,7,7.5,8]){
     if(b.stage!==stage)throw Error('wrong stage '+b.stage);
     if(el('active_batches').scrollWidth>el('active_batches').clientWidth+2)throw Error('stage overflow '+stage);
     if(stage===1){b.photoWax='wax.jpg';fill('s1_'+id,9);}
     if(stage===2)fill('s2_opoka_'+id,8);
     if(stage===3)fill('s3_'+id,2);
     if(stage===4){
       b.photoMetal='casting.jpg';
       if(el('s4_mat_metal_'+id).value)throw Error('preset metal');
       fill('s4_mat_metal_'+id,5);fill('s4_used_'+id,11);fill('s4_ret_'+id,4);
     }
     if(stage===8)fill('reject_'+id,1);
     if ([1,2,3,4,8].includes(stage)) {
       const fields = [...el('active_batches').querySelectorAll('input[id]:not([type=file]),select[id]')];
       const values = fields.map(field=>[field.id,field.value]);
       fields.at(-1)?.focus();
       renderBatches();
       for (const [key,value] of values) if(el(key)?.value!==value) throw Error('lost draft '+key);
       if (fields.length && document.activeElement.id!==fields.at(-1).id) throw Error('lost focus '+stage);
     }
     if(stage<5)window['completeStage'+stage](id);else completeStageN(id,stage);
   }
   return [energy.infinite,energy.stock,b.stageCosts[3],b.stages[3].kwh,b.stages[4].net,b.totalCost,data.stock.at(-1).remaining];
 });
 assert.deepEqual(cycle,[true,999999,30,6,7,61,2]);
 const shipment=await page.evaluate(async()=>{
   window.renderChats=window.renderArchive=()=>{};
   data.contractors=[{id:7,name:'Тест'},{id:8,name:'ТК',phone:'+7 (999) 123-45-67'}];
   renderSupplyCarriers();
   const el=id=>document.getElementById(id);
   el('sup_title').value="Отгрузка О'Брайен & Ко";
   el('sup_date').value='2026-12-19';
   el('sup_carrier').value='8';
   showSupplyCarrier();
   if(el('sup_contact').querySelector('a').href!=='tel:+79991234567')throw Error('carrier phone');
   el('sup_arrival').value='2026-12-23';
   el('sup_freight').value='100,50';
   el('sup_counterparty').replaceChildren(new Option('Тест','7'));
   renderSupplyStockSelect();
   const select=document.querySelector('.supply-stock-select');
   const lot=data.stock.at(-1);
   select.value=lot.id;
   if(!select.selectedOptions[0].textContent.includes('metal')) throw Error('missing metal');
   await addSupply();
   const supply=data.supplies.at(-1);
   supply.status='sent';
   finishSupply(supply.id);
   return [supply.status,lot.remaining,lot.remainingValue,data.archive.at(-1).cost,data.tasks.at(-1).done,data.tasks.at(-1).date_end,supply.transport_cost,supply.goods_cost,supply.carrier_name];
 });
 assert.deepEqual(shipment,['done',1,30.5,30.5,true,'2026-12-23',100.5,30.5,'ТК']);
 const rework = await page.evaluate(() => {
   recordProduction({ title: 'Проверка брака', items: [{ productId: 1, productName: 'Крест', qty: 3 }] });
   const batch = data.batches.at(-1);
   batch.stage = 7.5;
   for (let step = 1; step <= 7; step++) batch.stages[step].done = true;
   batch.stageCosts[2] = 15;
   batch.stages[7.5] = { photo: 'https://rusich.test/reject.jpg' };
   renderBatches();
   document.getElementById('qc_rejected_' + batch.id).value = '1';
   completeStageN(batch.id, 7.5);
   const needed = document.getElementById('package_needed_' + batch.id);
   needed.checked = false;
   renderBatches();
   if (document.getElementById(needed.id).checked) throw Error('Утерян выбор упаковки');
   completeStageN(batch.id, 8);
   return [batch.stage, batch.qty, batch.totalCost, batch.stages.production.packed,
     data.stock.some(row => row.batchId === String(batch.id))];
 });
 assert.deepEqual(rework, [1, 1, 15, 2, false]);
 const inventory=()=>page.evaluate(()=>JSON.stringify([data.stock,data.archive,data.supplies.at(-1).items]));
 const beforeEdit=await inventory();
 await page.setViewportSize({width:320,height:760});
 await page.evaluate(()=>openArchivedSupply(data.supplies.at(-1).id));
 await page.locator('#archived_supply_content .delivery-edit').click();
 const editor=page.locator('.delivery-dialog');
 assert.ok(await editor.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
 await editor.locator('[name=freight]').fill('250,50');
 await editor.locator('[name=arrival]').fill('2026-12-18');
 await editor.locator('[type=submit]').click();
 assert.ok(await editor.isVisible());
 await editor.locator('[name=arrival]').fill('2026-12-26');
 await editor.locator('[type=submit]').click();
 await editor.waitFor({state:'detached'});
 assert.match(await page.locator('#archived_supply_content').innerText(),/281 ₽/);
 assert.deepEqual(await page.evaluate(()=>[data.tasks.at(-1).date_end,data.tasks.at(-1).done,data.supplies.at(-1).status]),['2026-12-26',true,'done']);
 assert.equal(await inventory(),beforeEdit);
 await page.evaluate(()=>closeArchivedSupplyModal());
 const removal=await page.evaluate(async()=>{
   window.markDeleted=(state,key,id)=>{state[key]=state[key].filter(row=>String(row.id)!==String(id))};
   const original=data.batches.length,groupCount=data.groups.length;
   recordProduction({title:'Проверка удаления',dateStart:'2026-12-19',items:[1,2].map(qty=>({productId:1,productName:'Крест',qty}))});
   renderBatches();
   const button=document.querySelector('#active_batches button[onclick^="deleteGroup"]');
   window.confirm=()=>false;
   button.click();
   if(data.batches.length!==original+2)throw Error('cancel removed batches');
   window.confirm=()=>true;
   button.click();
   await Promise.resolve();
   return [data.batches.length-original,data.groups.length-groupCount,data.tasks.filter(t=>t.note==='Создано из раздела Партии').length,
     document.querySelectorAll('#done_batches button[onclick^="deleteBatch"]').length];
 });
 assert.deepEqual(removal,[0,0,0,0]);
 await page.addScriptTag({path:'src/features/batch-return.js'});
 await page.evaluate(()=>{
   const b=structuredClone(data.batches[0]);
   b.id='preview';b.finished=false;b.stage=8;b.totalCost=61;
   b.stages[8]={done:false};data.batches.push(b);renderBatches();
   window.calls=[];
   window.initCloud=async()=>({rpc:async(method,args)=>{
     calls.push([method,args.p_confirmation]);
     if(args.p_confirmation==='checked')return {data:{cancelled:true,id:b.id}};
     return {data:{id:b.id,product:b.productName,qty:b.qty,stage:b.stage,amount:b.totalCost,
       confirmation:'checked',lines:[
         {name:'Металл',unit:'г',qty:7,cost:7,before:13,after:20,unlimited:false},
         {name:'Электроэнергия',unit:'кВт·ч',qty:6,cost:30,unlimited:true}
       ]}};
   }});
   window.queueSync=async(state,readOnly)=>{
     if(!readOnly||calls.at(-1)[1]!=='checked')throw Error('unexpected update');
     state.batches=state.batches.filter(row=>row.id!==b.id);return {ok:true};
   };
 });
 const startReturn=()=>page.locator('button[onclick^="openBatchReturn"]').click();
 await startReturn();
 const preview=page.locator('#batch_return');
 await preview.locator('button.danger').waitFor();
 assert.match(await preview.innerText(),/13 → 20 г/);
 assert.ok(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await preview.locator('button').first().click();
 await preview.waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>calls.length),1);
 await startReturn();
 await preview.locator('button.danger').click();
 await preview.waitFor({state:'detached'});
 assert.deepEqual(await page.evaluate(()=>calls.map(c=>c[1])),[null,null,'checked']);
 assert.equal(await page.locator('button[onclick^="openBatchReturn"]').count(),0);
 assert.deepEqual(errors,[]);
 console.log('Production forms passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
