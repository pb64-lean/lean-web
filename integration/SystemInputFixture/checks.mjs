import assert from "node:assert/strict";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";
import { execFile as execute } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const exec=promisify(execute), pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const key=async value=>{await exec("xdotool",["key","--clearmodifiers",value]);await pause(150);};
const type=async value=>{await exec("xdotool",["type","--clearmodifiers","--delay","100","--",value]);await pause(200);};
const accessible=async()=>JSON.parse((await exec("python3",[fileURLToPath(new URL("./atspi.py",import.meta.url))])).stdout);
const action=async id=>{await exec("python3",[fileURLToPath(new URL("./atspi.py",import.meta.url)),id]);await pause(150);};

export async function runSystemChecks({tools:systemTools,output,session,start}) {
 const tools=await browserTools();
 const server=await serveFiles(new URL("../../",import.meta.url));
 const browser=await tools.chromium.launch({headless:false,args:["--force-renderer-accessibility","--ozone-platform=x11","--gtk-version=3"]});
 const result={engine:"chromium",browser:browser.version(),system:await readFile("/etc/os-release","utf8"),kernel:(await exec("uname",["-r"])).stdout.trim(),tools:systemTools.versions,input:"X11 XTEST key events through IBus Hangul, two-set Korean",errors:[]};
 const prepare=async(page,route,selector)=>{
  await page.goto(server.url+route);await page.locator(selector).waitFor();
  await page.evaluate(()=>{document.title="Lean Web System Input";globalThis.osEvents=[];for(const type of ["keydown","keyup","compositionstart","compositionupdate","compositionend","beforeinput","input"]) document.addEventListener(type,event=>osEvents.push({type,id:event.target.id,trusted:event.isTrusted,key:event.key,data:event.data,inputType:event.inputType,isComposing:event.isComposing,value:event.target.value}),true);});
  const windows=(await exec("xdotool",["search","--sync","--name","Lean Web System Input"])).stdout.trim().split("\n");
  await exec("xdotool",["windowfocus","--sync",windows.at(-1)]);await page.locator(selector).click();await pause(300);
 };
 try {
 const page=await browser.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>result.errors.push(e.message));
 await prepare(page,'/integration/TreeBrowserFixture/','#first-draft-a');
 await exec('ibus',['engine','hangul']);await pause(250);await key('Shift+space');await type('gksrmf');

 result.beforeReorder=await page.evaluate(()=>{globalThis.retainedInput=document.getElementById('first-draft-a');return {value:retainedInput.value,events:osEvents.slice(),searches:treeExample.searches.map(s=>s.query)};});
 assert.equal(result.beforeReorder.value,'한글');
 assert.ok(result.beforeReorder.events.some(e=>e.type==='compositionstart'&&e.trusted));
 assert.ok(result.beforeReorder.events.some(e=>e.type==='input'&&e.trusted&&e.isComposing));
 result.pending=await page.evaluate(()=>{document.getElementById('first-reverse').click();treeExample.second.updateProps({rootId:'second',limit:19});return {order:[...document.querySelectorAll('#first-rows section')].map(n=>n.dataset.key),same:retainedInput===document.getElementById('first-draft-a'),focused:document.activeElement===retainedInput,value:retainedInput.value,selection:[retainedInput.selectionStart,retainedInput.selectionEnd]};});
 assert.deepEqual(result.pending.order,['a','b']);assert.ok(result.pending.same&&result.pending.focused);assert.equal(result.pending.value,'한글');
 await key('Return');
 result.committed=await page.evaluate(()=>({order:[...document.querySelectorAll('#first-rows section')].map(n=>n.dataset.key),same:retainedInput===document.getElementById('first-draft-a'),focused:document.activeElement===retainedInput,value:retainedInput.value,events:osEvents.slice(),searches:treeExample.searches.map(s=>s.query),failures:treeExample.failures}));
 assert.deepEqual(result.committed.order,['b','a']);assert.ok(result.committed.same&&result.committed.focused);assert.equal(result.committed.value,'한글');
 const edits=result.committed.events.filter(e=>e.type==='input'&&e.id==='first-draft-a');
 assert.ok(edits.every(e=>e.trusted));assert.deepEqual(result.committed.searches,edits.map(e=>e.value));
 await key('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'first-save-a');await key('Return');
 assert.equal(await page.locator('#first-saved').textContent(),'a:한글');
 result.treeAccessibility=await accessible();
 const draft=result.treeAccessibility.find(node=>node.attributes.id==='first-draft-a');
 assert.equal(draft.name,'Draft a');assert.equal(draft.role,'entry');assert.equal(draft.text,'한글');assert.ok(draft.states.includes('editable'));
 await page.evaluate(()=>treeExample.first.updateProps({rootId:'first',limit:1}));
 result.invalidAccessibility=(await accessible()).find(node=>node.attributes.id==='first-draft-a');
 assert.ok(result.invalidAccessibility.states.includes('invalid-entry'));assert.match(result.invalidAccessibility.description,/at most 1/);
 await action('first-reset-a');assert.equal(await page.locator('#first-draft-a').inputValue(),'');
 await prepare(page,'/integration/HydrationFixture/','#delayed textarea');
 await page.evaluate(()=>{const ex=hydrationExample;globalThis.delayedIsland=ex.islands.register(document.getElementById('delayed'),{strategy:'manual',load:()=>ex.api,envelope:()=>ex.text('delayed')});globalThis.retainedTextarea=document.querySelector('#delayed textarea');});
 await key('Control+a');await key('BackSpace');
 await type('gksrmf');
 result.hydrationBefore=await page.evaluate(()=>({value:retainedTextarea.value,events:osEvents.slice(),activations:hydrationExample.activations}));
 assert.equal(result.hydrationBefore.value,'한글');
 result.adopted=await page.evaluate(async()=>{const first=delayedIsland.activate();const second=delayedIsland.activate();const mounted=await first;globalThis.adoptedRoot=mounted;return {once:first===second,status:mounted.status,same:retainedTextarea===document.querySelector('#delayed textarea'),focused:document.activeElement===retainedTextarea,value:retainedTextarea.value,model:hydrationExample.api.draftText(mounted.state),composition:hydrationExample.api.composition(mounted.state),activations:hydrationExample.activations.slice()};});
 assert.equal(result.adopted.status,'running');assert.ok(result.adopted.once&&result.adopted.same&&result.adopted.focused);assert.equal(result.adopted.value,'한글');assert.equal(result.adopted.model,'한글');assert.equal(result.adopted.composition,'active');assert.deepEqual(result.adopted.activations,['delayed']);
 await key('Return');
 result.hydrationEnd=await page.evaluate(()=>({value:retainedTextarea.value,model:hydrationExample.api.draftText(adoptedRoot.state),composition:hydrationExample.api.composition(adoptedRoot.state),events:osEvents.slice(),failures:hydrationExample.errors}));
 assert.equal(result.hydrationEnd.model,result.hydrationEnd.value);assert.equal(result.hydrationEnd.composition,'inactive');assert.match(result.hydrationEnd.value,/^한글\n?$/);assert.deepEqual(result.hydrationEnd.failures,[]);
 result.disposed=await page.evaluate(()=>{delayedIsland.dispose();return adoptedRoot.renderer.inspectResources();});assert.ok(Object.values(result.disposed).every(n=>n===0));assert.deepEqual(result.errors,[]);

  await exec("ibus",["engine","xkb:us::eng"]);
  await prepare(page,"/integration/SystemInputFixture/","#text");
  await start(join(systemTools.orca,"bin/orca"),["--disable=speech","--disable=braille","--user-prefs",join(session,"orca-prefs"),"--debug-file",join(output,"orca-debug.log")],"orca");
  await pause(1200);
  await page.locator("h1").click();await pause(500);await key("Tab");await pause(700);
  await exec("xdotool",["key","--clearmodifiers","--repeat","2","--repeat-delay","100","Insert+a"]);await pause(500);
  assert.equal(await page.evaluate(()=>document.activeElement.id),"text");
  await key("KP_Enter");await type("Alex");assert.equal(await page.locator("#text").inputValue(),"Alex");
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement.id),"notes");
  await key("KP_Enter");await type("One");await key("Return");await type("Two");assert.equal(await page.locator("#notes").inputValue(),"One\nTwo");
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement.id),"decimal");
  await key("KP_Enter");await type("-.");assert.equal(await page.locator("#decimal").inputValue(),"-.");
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement.id),"enabled");await key("space");assert.equal(await page.locator("#enabled").isChecked(),true);
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement.id),"choice");await key("Down");assert.equal(await page.locator("#choice").inputValue(),"second");
  result.controlsAccessibility=await accessible();
  const control=id=>result.controlsAccessibility.find(node=>node.attributes.id===id);
  for(const [id,name,role] of [["text","Name","entry"],["notes","Notes","entry"],["decimal","Amount","entry"],["enabled","Enabled","check box"],["choice","Choice","combo box"],["submit","Submit","button"],["reset","Reset","button"]]) {
   assert.equal(control(id)?.name,name);assert.equal(control(id).role,role);assert.ok(control(id).states.includes("focusable"));
  }
  assert.equal(control("text").text,"Alex");assert.equal(control("notes").text,"One\nTwo");assert.equal(control("decimal").text,"-.");assert.ok(control("enabled").states.includes("checked"));
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement.id),"submit");await key("Return");assert.equal(await page.locator("#submissions").textContent(),"1");
  await action("enabled");assert.equal(await page.locator("#enabled").isChecked(),false);
  await action("submit");assert.equal(await page.locator("#submissions").textContent(),"2");
  await action("reset");assert.equal(await page.locator("#text").inputValue(),"");assert.equal(await page.locator("#notes").inputValue(),"");assert.equal(await page.locator("#decimal").inputValue(),"");assert.equal(await page.locator("#enabled").isChecked(),false);assert.equal(await page.locator("#choice").inputValue(),"first");
  await pause(200);
  const orca=await readFile(join(output,"orca-debug.log"),"utf8");
  result.orcaSpeech=orca.split("\n").filter(line=>line.includes("SPEECH OUTPUT:"));
  for(const label of ["Name","Notes","Amount","Enabled","Choice","Submit"]) assert.ok(result.orcaSpeech.some(line=>line.includes(label)),`Orca did not present ${label}`);
  result.controlDisposal=await page.evaluate(()=>{systemInputExample.app.dispose();if(systemInputExample.errors.length)throw Error(systemInputExample.errors.join(";"));return systemInputExample.app.renderer.inspectResources();});assert.ok(Object.values(result.controlDisposal).every(value=>value===0));
  result.status="passed";
  result.summary={system:"NixOS X11",browser:result.browser,ime:"IBus Hangul",orca:systemTools.versions.orca,composition:"passed",hydration:"passed",keyboard:"passed",atspi:"passed",orcaPresentation:"passed",audio:"disabled; generated speech messages checked"};
 } catch(error) {result.status="failed";result.error=error.stack;throw error;}
 finally {await writeFile(join(output,"results.json"),JSON.stringify(result,null,2));await browser.close();await server.close();}
}
