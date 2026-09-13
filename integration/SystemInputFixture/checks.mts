import type { Page } from "playwright-core";
import type { ChildProcess } from "node:child_process";
import type { IslandHandle } from "../../runtime/islands.mjs";
import type { hydrateComponent } from "../../runtime/hydrate.mjs";
import type {} from "../TreeBrowserFixture/main.mjs";
import type {} from "../HydrationFixture/main.mjs";
import type {} from "./main.mjs";

export interface SystemTools {
  xorg: string; dbus: string; ibus: string; xdotool: string; setxkbmap: string;
  glib: string; python: string; atspi: string; schemas: string; glibLibrary: string; orca: string;
  versions: {[name: string]: string};
}
export type Start = (path: string, args: string[], name: string) => Promise<ChildProcess>;
interface AccessibleNode {
  name: string; role: string; attributes: {[name: string]: string}; description: string;
  states: string[]; interfaces: string[]; text?: string; actions?: string[];
}
interface ObservedInput {type: string; id: string; trusted: boolean; key?: string; data?: string | null; inputType?: string; isComposing?: boolean; value?: string;}
declare global {
  var osEvents: ObservedInput[];
  var retainedInput: HTMLInputElement;
  var retainedTextarea: HTMLTextAreaElement;
  var delayedIsland: IslandHandle;
  var adoptedRoot: ReturnType<typeof hydrateComponent>;
}

import assert from "node:assert/strict";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";
import { execFile as execute } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const exec=promisify(execute), pause=(ms: number)=>new Promise(resolve=>setTimeout(resolve,ms));
const key=async (value: string)=>{await exec("xdotool",["key","--clearmodifiers",value]);await pause(150);};
const type=async (value: string)=>{await exec("xdotool",["type","--clearmodifiers","--delay","100","--",value]);await pause(200);};
const accessible=async()=>JSON.parse((await exec("python3",[fileURLToPath(new URL("./atspi.py",import.meta.url))])).stdout) as AccessibleNode[];
const action=async (id: string)=>{await exec("python3",[fileURLToPath(new URL("./atspi.py",import.meta.url)),id]);await pause(150);};

export async function runSystemChecks({tools:systemTools,output,session,start}: {tools: SystemTools; output: string; session: string; start: Start}) {
 const tools=await browserTools();
 const server=await serveFiles(new URL("../../",import.meta.url));
 const browser=await tools.chromium.launch({headless:false,args:["--force-renderer-accessibility","--ozone-platform=x11","--gtk-version=3"]});
 const result: {[name: string]: unknown; errors: string[]; browser: string}={engine:"chromium",browser:browser.version(),system:await readFile("/etc/os-release","utf8"),kernel:(await exec("uname",["-r"])).stdout.trim(),tools:systemTools.versions,input:"X11 XTEST key events through IBus Hangul, two-set Korean",errors:[]};
 const prepare=async(page: Page,route: string,selector: string)=>{
  await page.goto(server.url+route);await page.locator(selector).waitFor();
  await page.evaluate(()=>{document.title="Lean Web System Input";globalThis.osEvents=[];for(const type of ["keydown","keyup","compositionstart","compositionupdate","compositionend","beforeinput","input"]) document.addEventListener(type,event=>{const input=event as Event & Partial<KeyboardEvent> & Partial<InputEvent>;const target=event.target as HTMLInputElement;osEvents.push({type,id:target.id,trusted:input.isTrusted,key:input.key,data:input.data,inputType:input.inputType,isComposing:input.isComposing,value:target.value});},true);});
  const windows=(await exec("xdotool",["search","--sync","--name","Lean Web System Input"])).stdout.trim().split("\n");
  await exec("xdotool",["windowfocus","--sync",windows.at(-1)!]);await page.locator(selector).click();await pause(300);
 };
 try {
 const page=await browser.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>result.errors.push(e.message));
 await prepare(page,'/integration/TreeBrowserFixture/','#first-draft-a');
 await exec('ibus',['engine','hangul']);await pause(250);await key('Shift+space');await type('gksrmf');

 const beforeReorder=result.beforeReorder=await page.evaluate(()=>{globalThis.retainedInput=(document.getElementById('first-draft-a') as HTMLInputElement);return {value:retainedInput.value,events:osEvents.slice(),searches:treeExample.searches.map(s=>s.query)};});
 assert.equal(beforeReorder.value,'한글');
 assert.ok(beforeReorder.events.some(e=>e.type==='compositionstart'&&e.trusted));
 assert.ok(beforeReorder.events.some(e=>e.type==='input'&&e.trusted&&e.isComposing));
 const pending=result.pending=await page.evaluate(()=>{document.getElementById('first-reverse')!.click();treeExample.second.updateProps({rootId:'second',limit:19});return {order:[...document.querySelectorAll('#first-rows section')].map(n=>(n as HTMLElement).dataset.key),same:retainedInput===(document.getElementById('first-draft-a') as HTMLInputElement),focused:document.activeElement===retainedInput,value:retainedInput.value,selection:[retainedInput.selectionStart,retainedInput.selectionEnd]};});
 assert.deepEqual(pending.order,['a','b']);assert.ok(pending.same&&pending.focused);assert.equal(pending.value,'한글');
 await key('Return');
 const committed=result.committed=await page.evaluate(()=>({order:[...document.querySelectorAll('#first-rows section')].map(n=>(n as HTMLElement).dataset.key),same:retainedInput===(document.getElementById('first-draft-a') as HTMLInputElement),focused:document.activeElement===retainedInput,value:retainedInput.value,events:osEvents.slice(),searches:treeExample.searches.map(s=>s.query),failures:treeExample.failures}));
 assert.deepEqual(committed.order,['b','a']);assert.ok(committed.same&&committed.focused);assert.equal(committed.value,'한글');
 const edits=committed.events.filter(e=>e.type==='input'&&e.id==='first-draft-a');
 assert.ok(edits.every(e=>e.trusted));assert.deepEqual(committed.searches,edits.map(e=>e.value));
 await key('Tab');assert.equal(await page.evaluate(()=>document.activeElement!.id),'first-save-a');await key('Return');
 assert.equal(await page.locator('#first-saved').textContent(),'a:한글');
 const treeAccessibility=result.treeAccessibility=await accessible();
 const draft=treeAccessibility.find(node=>node.attributes.id==='first-draft-a')!;
 assert.equal(draft.name,'Draft a');assert.equal(draft.role,'entry');assert.equal(draft.text,'한글');assert.ok(draft.states.includes('editable'));
 await page.evaluate(()=>treeExample.first.updateProps({rootId:'first',limit:1}));
 const invalidAccessibility=result.invalidAccessibility=(await accessible()).find(node=>node.attributes.id==='first-draft-a')!;
 assert.ok(invalidAccessibility.states.includes('invalid-entry'));assert.match(invalidAccessibility.description,/at most 1/);
 await action('first-reset-a');assert.equal(await page.locator('#first-draft-a').inputValue(),'');
 await prepare(page,'/integration/HydrationFixture/','#delayed textarea');
 await page.evaluate(()=>{const ex=hydrationExample;globalThis.delayedIsland=ex.islands.register(document.getElementById('delayed')!,{strategy:'manual',load:()=>ex.api,envelope:()=>ex.text('delayed')});globalThis.retainedTextarea=document.querySelector<HTMLTextAreaElement>('#delayed textarea')!;});
 await key('Control+a');await key('BackSpace');
 await type('gksrmf');
 const hydrationBefore=result.hydrationBefore=await page.evaluate(()=>({value:retainedTextarea.value,events:osEvents.slice(),activations:hydrationExample.activations}));
 assert.equal(hydrationBefore.value,'한글');
 const adopted=result.adopted=await page.evaluate(async()=>{const first=delayedIsland.activate();const second=delayedIsland.activate();const mounted=(await first)!;globalThis.adoptedRoot=mounted;return {once:first===second,status:mounted.status,same:retainedTextarea===document.querySelector<HTMLTextAreaElement>('#delayed textarea')!,focused:document.activeElement===retainedTextarea,value:retainedTextarea.value,model:hydrationExample.api.draftText(mounted.state),composition:hydrationExample.api.composition(mounted.state),activations:hydrationExample.activations.slice()};});
 assert.equal(adopted.status,'running');assert.ok(adopted.once&&adopted.same&&adopted.focused);assert.equal(adopted.value,'한글');assert.equal(adopted.model,'한글');assert.equal(adopted.composition,'active');assert.deepEqual(adopted.activations,['delayed']);
 await key('Return');
 const hydrationEnd=result.hydrationEnd=await page.evaluate(()=>({value:retainedTextarea.value,model:hydrationExample.api.draftText(adoptedRoot.state),composition:hydrationExample.api.composition(adoptedRoot.state),events:osEvents.slice(),failures:hydrationExample.errors}));
 assert.equal(hydrationEnd.model,hydrationEnd.value);assert.equal(hydrationEnd.composition,'inactive');assert.match(hydrationEnd.value,/^한글\n?$/);assert.deepEqual(hydrationEnd.failures,[]);
 const disposed=result.disposed=await page.evaluate(()=>{delayedIsland.dispose();return adoptedRoot.renderer.inspectResources();});assert.ok(Object.values(disposed).every(n=>n===0));assert.deepEqual(result.errors,[]);

  await exec("ibus",["engine","xkb:us::eng"]);
  await prepare(page,"/integration/SystemInputFixture/","#text");
  await start(join(systemTools.orca,"bin/orca"),["--disable=speech","--disable=braille","--user-prefs",join(session,"orca-prefs"),"--debug-file",join(output,"orca-debug.log")],"orca");
  await pause(1200);
  await page.locator("h1").click();await pause(500);await key("Tab");await pause(700);
  await exec("xdotool",["key","--clearmodifiers","--repeat","2","--repeat-delay","100","Insert+a"]);await pause(500);
  assert.equal(await page.evaluate(()=>document.activeElement!.id),"text");
  await key("KP_Enter");await type("Alex");assert.equal(await page.locator("#text").inputValue(),"Alex");
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement!.id),"notes");
  await key("KP_Enter");await type("One");await key("Return");await type("Two");assert.equal(await page.locator("#notes").inputValue(),"One\nTwo");
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement!.id),"decimal");
  await key("KP_Enter");await type("-.");assert.equal(await page.locator("#decimal").inputValue(),"-.");
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement!.id),"enabled");await key("space");assert.equal(await page.locator("#enabled").isChecked(),true);
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement!.id),"choice");await key("Down");assert.equal(await page.locator("#choice").inputValue(),"second");
  const controlsAccessibility=result.controlsAccessibility=await accessible();
  const control=(id: string)=>controlsAccessibility.find(node=>node.attributes.id===id)!;
  for(const [id,name,role] of [["text","Name","entry"],["notes","Notes","entry"],["decimal","Amount","entry"],["enabled","Enabled","check box"],["choice","Choice","combo box"],["submit","Submit","button"],["reset","Reset","button"]]) {
   assert.equal(control(id)?.name,name);assert.equal(control(id).role,role);assert.ok(control(id).states.includes("focusable"));
  }
  assert.equal(control("text").text,"Alex");assert.equal(control("notes").text,"One\nTwo");assert.equal(control("decimal").text,"-.");assert.ok(control("enabled").states.includes("checked"));
  await key("Tab");assert.equal(await page.evaluate(()=>document.activeElement!.id),"submit");await key("Return");assert.equal(await page.locator("#submissions").textContent(),"1");
  await action("enabled");assert.equal(await page.locator("#enabled").isChecked(),false);
  await action("submit");assert.equal(await page.locator("#submissions").textContent(),"2");
  await action("reset");assert.equal(await page.locator("#text").inputValue(),"");assert.equal(await page.locator("#notes").inputValue(),"");assert.equal(await page.locator("#decimal").inputValue(),"");assert.equal(await page.locator("#enabled").isChecked(),false);assert.equal(await page.locator("#choice").inputValue(),"first");
  await pause(200);
  const orca=await readFile(join(output,"orca-debug.log"),"utf8");
  const orcaSpeech=result.orcaSpeech=orca.split("\n").filter(line=>line.includes("SPEECH OUTPUT:"));
  for(const label of ["Name","Notes","Amount","Enabled","Choice","Submit"]) assert.ok(orcaSpeech.some(line=>line.includes(label)),`Orca did not present ${label}`);
  const controlDisposal=result.controlDisposal=await page.evaluate(()=>{systemInputExample.app.dispose();if(systemInputExample.errors.length)throw Error(systemInputExample.errors.join(";"));return systemInputExample.app.renderer.inspectResources();});assert.ok(Object.values(controlDisposal).every(value=>value===0));
  result.status="passed";
  result.summary={system:"NixOS X11",browser:result.browser,ime:"IBus Hangul",orca:systemTools.versions.orca,composition:"passed",hydration:"passed",keyboard:"passed",atspi:"passed",orcaPresentation:"passed",audio:"disabled; generated speech messages checked"};
 } catch(error) {result.status="failed";result.error=(error as Error).stack;throw error;}
 finally {await writeFile(join(output,"results.json"),JSON.stringify(result,null,2));await browser.close();await server.close();}
}
