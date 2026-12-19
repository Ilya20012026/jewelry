const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
 const page=await browser.newPage({viewport:{width:360,height:800}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.fulfill({contentType:'text/css',body:''}));
 await page.setContent('<div id="app_main">'+['production','service','modals'].map(v=>fs.readFileSync('src/views/'+v+'.html','utf8')).join('')+'</div>');
 for(const path of ['src/styles.css','src/workspace.css'])await page.addStyleTag({path});
 for(const name of ['domain/accounting','features/core','features/workspace-sections','features/material-appearance','features/catalog','features/batches','features/production-preview']) await page.addScriptTag({path:'src/'+name+'.js'});
 await page.evaluate(()=>{
   document.body.className='is-admin';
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
  for(const id of ['products','refs','batches','supplies']){
   const issues=await page.evaluate(id=>{
    document.querySelectorAll('.main-section,.tab').forEach(t=>t.classList.remove('active'));
    const tab=document.getElementById(id);
    tab.closest('.main-section').classList.add('active');tab.classList.add('active');
    tab.querySelectorAll('details').forEach(d=>d.open=true);
    return [tab.clientWidth,tab.scrollWidth,...Array.from(tab.querySelectorAll('.production-grid,.norm-grid,.reference-grid,.batch-plan')).filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className)];
   },id);
   if(issues[0]<10||issues[1]>issues[0]+3||issues.length>2) assert.fail(JSON.stringify({width,id,issues}));
  }
 }
 assert.equal(await page.locator('[id^=s1_wax_]').inputValue(),'1');
 assert.deepEqual(errors,[]);
 console.log('Production forms passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
