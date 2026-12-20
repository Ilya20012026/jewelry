// Standalone fixture, no network or production changes.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
  try {
    for(const width of [320,390,540,768,1280]){
      const page=await browser.newPage({viewport:{width,height:900}});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.clock.setFixedTime(new Date(2026,11,20,12));
      const html=fs.readFileSync('src/views/company.html','utf8');
      await page.setContent('<div id="app_main" style="display:block;padding:8px"><div class="card">'+
        html.slice(html.indexOf('<div class="calendar-header">'),html.indexOf('<div id="day_tasks_list">'))+
        '<div id="day_tasks_list"></div></div></div>');
      for(const file of ['styles.css','workspace.css']) await page.addStyleTag({path:'src/'+file});
      await page.addScriptTag({path:'src/features/core.js'});
      await page.addScriptTag({path:'src/features/catalog.js'});
      await page.addScriptTag({path:'src/features/calendar.js'});
      await page.evaluate(()=>{
        window.isSupplyPlan=()=>false;
        const task=(id,type,start,end=start)=>({id,type,title:id,date_start:start,date_end:end});
        const date='2026-12-20';
        data={tasks:[
          task('prev','task','2026-11-29','2026-12-02'),
          task('next','supply_task','2026-12-30','2027-01-03'),
          task('five','restock','2026-12-21','2026-12-25'),
          task('blue','task',date),task('green','new_item',date),
          task('span','supply_task','2026-12-18','2026-12-23'),
          task('same','restock','2026-12-26','2026-12-27'),
          {...task('weekly','task','2026-12-03','2026-12-05'),repeat:'weekly'},
          ...Array.from({length:6},(_,i)=>task('bar'+i,['task','new_item','restock'][i%3],'2026-12-09','2026-12-12')),
          ...Array.from({length:12},(_,i)=>task('dot'+i,'task','2026-12-10'))
        ]};
        renderCalendar();
      });
      const grid=page.locator('#calendar_grid');
      const day=n=>grid.locator('[data-date="2026-12-'+String(n).padStart(2,'0')+'"]');
      if(process.env.CALENDAR_PREVIEW)await grid.locator('..').screenshot({path:path.join(process.env.CALENDAR_PREVIEW,'calendar-'+width+'.png')});
      const five=grid.locator('.cal-period[title=five]');
      assert.equal(await five.count(),1);
      assert.equal(await five.locator('b').innerText(),'21–25 дек');
      assert.equal(await grid.locator('.dot[title=five]').count(),0);
      assert.equal(await grid.locator('.cal-period[title=prev]').getAttribute('data-open'),'2026-12-01');
      assert.equal(await day(10).locator('.cal-extra').innerText(),width>1100?'+14 задач':'+14');
      assert.equal((await day(10).boundingBox()).height,(await day(4).boundingBox()).height);
      await day(10).locator('.day-number').hover();
      if(width>800){
        await page.waitForSelector('.cal-preview',{timeout:2000});
        assert.equal(await page.locator('.cal-preview div').count(),19);
        assert.equal(await page.locator('.cal-preview header span').innerText(),'19 задач');
        await page.mouse.move(1,1);
        await page.waitForSelector('.cal-preview',{state:'detached',timeout:1500});
      }
      assert.equal(await day(10).locator('.dot').count(),3);
      await five.hover();
      assert.equal(await grid.locator('.in-period').count(),5);
      const box=await five.boundingBox();
      const first=await day(21).boundingBox(), last=await day(25).boundingBox();
      assert.ok(Math.abs(first.x-box.x)<7 && Math.abs(last.x+last.width-box.x-box.width)<7);
      assert.equal(await grid.locator('.cal-period[title=span]').count(),2);
      await five.click({position:{x:(await day(22).boundingBox()).x-box.x+10,y:6}});
      assert.equal(await day(22).getAttribute('aria-pressed'),'true');
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.task),'five');
      assert.equal(await page.locator('#day_tasks_list .stage').count(),2);
      assert.ok(await grid.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await day(20).locator('.day-number').click();
      assert.deepEqual(await day(20).locator('.dot').evaluateAll(els=>els.map(el=>getComputedStyle(el).backgroundColor).sort()),
        ['rgb(34, 197, 94)','rgb(59, 130, 246)']);
      assert.equal(await day(20).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(35, 35, 41)');
      await day(10).press('Enter');
      assert.equal(await page.locator('#day_tasks_list .stage').count(),19);
      const original=await page.evaluate(()=>data.tasks);
      await page.evaluate(()=>{
        data.tasks=['Пополнение: Поставка 60 штук','тест','тест 2'].map((title,id)=>({
          title,id:id+1,type:id?'task':'restock',date_start:'2026-12-21',date_end:'2026-12-27'
        }));
        renderCalendar();
      });
      const badge=day(23).locator('.cal-extra');
      const lower=await grid.locator('.cal-period').nth(1).boundingBox();
      assert.ok((await badge.boundingBox()).y>=lower.y+lower.height);
      assert.equal(await badge.textContent(),'+1 задача');
      if(width===1280){
        await day(23).locator('.day-number').hover();
        await page.waitForSelector('.cal-preview',{timeout:2000});
        if(process.env.CALENDAR_PREVIEW){
          const rect=await day(23).boundingBox();
          await page.screenshot({clip:{x:rect.x-8,y:rect.y-8,width:rect.width+346,height:328},path:path.join(process.env.CALENDAR_PREVIEW,'calendar-detail.png')});
        }
      }
      await page.evaluate(tasks=>{ data.tasks=tasks; changeMonth(1); },original);
      assert.equal(await grid.locator('.cal-period[title=next]').count(),1);
      assert.deepEqual(errors,[]);
      console.log(width,'passed');
      await page.close();
    }
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
