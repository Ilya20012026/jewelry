const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
 try{
  for(const width of [360,1280]){
   const page=await browser.newPage({viewport:{width,height:850}});
   page.setDefaultTimeout(5000);
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>r.abort());
   await page.setContent('<div id="app_main" style="display:block">'+fs.readFileSync('src/views/company.html','utf8').split('<div id="company-boards"')[0]+'</div></div>');
   for(const file of ['styles.css','workspace.css'])await page.addStyleTag({content:fs.readFileSync('src/'+file,'utf8').replace(/@import[^;]+;[^\n]*/g,'')});
   for(const file of ['core','catalog','calendar','personal-calendar'])await page.addScriptTag({path:'src/features/'+file+'.js'});
   await page.evaluate(async()=>{
    document.body.classList.add('is-master');
    const store=new Map();
    const sb={from(name){
      if(name!=='personal_calendar_tasks')throw Error('Shared table');
      let op,fields;const filters=[];
      return {
        eq(key,val){filters.push(row=>row[key]===val);return this},
        select(){return this},order(){return this},
        insert(f){op='add';fields=f;return this},
        update(f){op='patch';fields=f;return this},
        delete(){op='remove';return this},
        async maybeSingle(){
          const item=op==='add'?{...fields,revision:0,done:false,completed_dates:[]}:
            [...store.values()].find(row=>filters.every(f=>f(row)));
          if(!item)return {data:null};
          if(op==='remove')store.delete(item.id);
          else store.set(item.id,{...item,...fields});
          return {data:structuredClone(store.get(item.id)||item)};
        },
        all(){return [...store.values()].filter(row=>filters.every(f=>f(row)))}
      };
    },auth:{onAuthStateChange(fn){window.authEvent=fn}}};
    if(!crypto.randomUUID)crypto.randomUUID=()=>String(Math.random()).slice(2);
    window.initCloud=async()=>sb;window.selectAllRows=async q=>q.all();
    window.tabAllowed=()=>true;window.showToast=()=>{};
    window.current={id:'employee',authUserId:'alice'};
    window.getCurrentUser=()=>window.current;
    window.confirm=()=>true;
    data.tasks=[];data.products=[];
    await personalCalendar.start();renderCalendar();
   });
   await page.locator('#company-calendar summary').first().click();
   await page.selectOption('#task_type','personal');
   assert.equal(await page.isVisible('#task_responsible'),false);
   await page.fill('#task_title','Только моё');
   await page.fill('#task_note','Секрет');
   await page.fill('#task_date_start','2026-12-20');
   await page.selectOption('#task_repeat','weekly');
   await page.click('#calendar_add');
   const day=page.locator('#day_tasks_list');
   await day.getByText('Секрет',{exact:false}).waitFor();
   assert.equal(await day.getByText('Обсудить',{exact:false}).count(),0);
   assert.equal(await page.evaluate(()=>JSON.stringify(data).includes('Секрет')||getTasksForDay('2026-12-20').length>0),false);
   await day.getByText('Выполнено',{exact:false}).click();
   await day.getByText('Вернуть',{exact:false}).waitFor();
   await page.evaluate(()=>selectDay('2026-12-27'));
   await day.getByText('Выполнено',{exact:false}).waitFor();
   await page.evaluate(()=>authEvent('SIGNED_OUT',null));
   assert.equal(await page.locator('body').innerText().then(t=>t.includes('Секрет')),false);
   await page.evaluate(async()=>{window.current={id:'owner',authUserId:'bob'};await personalCalendar.start();selectDay('2026-12-20')});
   assert.equal(await day.locator('[data-task]').count(),0);
   await page.evaluate(async()=>{window.current={id:'employee',authUserId:'alice'};await personalCalendar.start();selectDay('2026-12-20')});
   await day.getByText('Удалить',{exact:false}).click();
   await day.getByText('На этот день задач нет.',{exact:false}).waitFor();
   assert.deepEqual(errors,[]);
   await page.close();
   console.log(width,'private tasks passed');
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
