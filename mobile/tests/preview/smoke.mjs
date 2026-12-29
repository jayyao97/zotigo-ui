#!/usr/bin/env node
// Controls one disposable tab in the existing Chrome. Never launches another browser.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const output = process.argv[2];
if (!output || !path.isAbsolute(output)) throw new Error('Usage: node smoke.mjs /absolute/external/artifacts/output [http://127.0.0.1:8091]');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
if (path.resolve(output) === repo || path.resolve(output).startsWith(repo + path.sep)) throw new Error('Output must be outside the source repository.');
const address = process.argv[3] ?? 'http://127.0.0.1:8091';
const url = new URL(address);
if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('This smoke test only accepts the local fixture preview.');
await fs.mkdir(output, { recursive: true });
const target = await (await fetch('http://localhost:9222/json/new?about:blank', { method: 'PUT' })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map(); let sequence = 0;
const checks = [], screenshots = [], runtimeErrors = [];
await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(String(data));
  if (message.id) { const callback = pending.get(message.id); if (callback) { clearTimeout(callback.timer); pending.delete(message.id); message.error ? callback.reject(new Error(JSON.stringify(message.error))) : callback.resolve(message.result); } }
  else if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails.text + ': ' + (message.params.exceptionDetails.exception?.description ?? ''));
});
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, 15000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(expression, description = expression, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await evaluate(expression)) return; await delay(100); }
  throw new Error('Timed out: ' + description);
}
const visibleButtons = `[...document.querySelectorAll('[role="button"],[role="link"],[role="radio"],button,a')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')`;
async function click(label, within = 'body') {
  const predicate = `e.closest(${JSON.stringify(within)}) && (e.getAttribute('aria-label') === ${JSON.stringify(label)} || e.textContent.trim().startsWith(${JSON.stringify(label)}))`;
  await wait(`${visibleButtons}.some(e => ${predicate})`, 'button ' + label);
  await evaluate(`(() => { const e = ${visibleButtons}.find(e => ${predicate}); e.scrollIntoView({block:'center'}); e.click(); })()`);
  await delay(150);
}
// Exercise hit testing inside the sheet. Calling element.click() bypasses covering views.
async function tapSheet(label) {
  const button = `${visibleButtons}.find(e => e.closest('[role="dialog"]') && (e.getAttribute('aria-label') === ${JSON.stringify(label)} || e.textContent.trim().startsWith(${JSON.stringify(label)})))`;
  await wait(`(async () => {
    const e = ${button};
    if (!e) return false;
    const r = e.getBoundingClientRect();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return r.x === e.getBoundingClientRect().x && r.left >= 0 && r.right <= innerWidth
      && e.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
  })()`, 'unobstructed sheet button ' + label);
  const point = await evaluate(`(() => {
    const r = (${button}).getBoundingClientRect();
    return {x: r.x + r.width/2, y: r.y + r.height/2};
  })()`);
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function back() {
  const predicate = `/back/i.test(e.getAttribute('aria-label') || '')`;
  await wait(`${visibleButtons}.some(e => ${predicate})`, 'back navigation');
  await evaluate(`${visibleButtons}.find(e => ${predicate}).click()`); await delay(150);
}
async function input(label, text) {
  await wait(`!!document.querySelector('[aria-label="${label}"]')`, 'input ' + label);
  await evaluate(`(() => { const e = document.querySelector('[aria-label="${label}"]'); const p = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(text)}); e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
}
async function shot(name) {
  await delay(200);
  const result = await call('Page.captureScreenshot', { format: 'png' });
  const filename = name + '.png'; await fs.writeFile(path.join(output, filename), Buffer.from(result.data, 'base64')); screenshots.push(filename);
}
async function bodyIncludes(text) { await wait(`document.body?.innerText.includes(${JSON.stringify(text)})`, 'text ' + text); }
try {
  await call('Runtime.enable'); await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
  const home = new URL(address);
  home.searchParams.set("home", "");
  await call('Page.navigate', { url: home.href });
  await bodyIncludes('Home: Multi-host mobile architecture');
  await bodyIncludes('Main Agent');
  await delay(500);
  assert.equal(await evaluate("document.body.innerText.match(/Main Agent/g)?.length"), 1, 'Only the dedicated Main Agent shortcut is shown');
  assert.equal(await evaluate("document.body.innerText.includes('The iPad split view needs one more check')"), false);
  await evaluate('__ZOTIGO_PREVIEW__.emptyMainConversation()');
  await click('Main Agent'); await bodyIncludes('Start a conversation in this workspace.');
  await wait(`__ZOTIGO_PREVIEW__.snapshot('home').activeStreams === 1`, 'empty main session connects');
  await shot('main-empty-phone');
  checks.push('With automatic launch off, Home opens an empty Main Agent with a live event stream');
  await back(); await bodyIncludes('Home: Multi-host mobile architecture');
  await evaluate('__ZOTIGO_PREVIEW__.beforeFirstMainOpen()');
  await click('Settings'); await click('Main Agent'); await bodyIncludes('Global default');
  await click('Main conversation model'); await bodyIncludes('Use Global default');
  await shot('main-initial-zotigo');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] [role="tab"]')].find(e => e.textContent === "Codex").click()`); await click('high', '[role="dialog"]');
  await shot('main-initial-codex');
  await click('Use gpt-5.3-codex'); await bodyIncludes('Codex · gpt-5.3-codex · high');
  await wait(`!document.querySelector('[role="dialog"]')`);
  await click('Main conversation model');
  await wait(`[...document.querySelectorAll('[role="dialog"] [role="radio"][aria-checked="true"]')].some(e => e.textContent === "high")`, 'saved initial effort');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] [role="tab"]')].find(e => e.textContent === "Zotigo").click()`);
  await click('Global default', '[role="dialog"]'); await click('Use Global default');
  await wait(`!document.querySelector('[role="dialog"]')`);
  await bodyIncludes('Global default');
  assert.equal(await evaluate("document.body.innerText.includes('Switch runtime')"), false);
  checks.push('Before first open the regular picker saves a Codex effort and restores the global default without a runtime switch');
  await evaluate(`document.querySelector('[aria-label="Enable Main Agent"]').click()`);
  await bodyIncludes('Enable with Full access');
  assert.equal(await evaluate("__ZOTIGO_PREVIEW__.snapshot('home').main.enabled"), false);
  await shot('main-first-access');
  await click('Auto', '[role="dialog"]');
  await click('Enable with Auto', '[role="dialog"]');
  await wait(`__ZOTIGO_PREVIEW__.snapshot('home').main.initial_approval_policy === 'auto'`);
  const summaries = `document.querySelector('[aria-label="Update session summaries automatically"]')`;
  const reminders = `document.querySelector('[aria-label="Highlight important updates in chat"]')`;
  const tracking = `document.querySelector('[aria-label="Track tasks from conversations"]')`;
  await wait(`!${summaries}.disabled && ${tracking}?.disabled && !${tracking}.checked`);
  await evaluate(`${summaries}.click()`);
  await wait(`${summaries}.checked && !${summaries}.disabled && ${reminders}.disabled`);
  await wait(`!${tracking}.disabled`);
  await evaluate(`${tracking}.click()`);
  await wait(`${tracking}.checked && !${tracking}.disabled && !${reminders}.checked`);
  await evaluate(`${tracking}.scrollIntoView({block:"center"})`);
  await shot('main-conversation-tracking');
  await evaluate(`${summaries}.click()`);
  await wait(`!${tracking}.checked && ${tracking}.disabled && !${summaries}.disabled`);
  checks.push('Conversation tracking requires summaries, works without reminders and turns off with summaries');
  await evaluate(`${summaries}.click()`);
  await wait(`${summaries}.checked && !${tracking}.checked`);
  await bodyIncludes('Open the main conversation once');
  checks.push('First enable waits for access confirmation and honors Auto instead of the preselected Full access');
  await call('Page.navigate', { url: address });
  await call('Page.bringToFront');
  await wait(`typeof __ZOTIGO_PREVIEW__ !== 'undefined'`);
  // The remembered host advertises Main Agent. Compact screens keep Home under chat.
  await bodyIncludes('The iPad split view needs one more check');
  await bodyIncludes('The iPad split view passed the navigation checks.'); await shot('main-start-phone');
  // Native inverted FlatList applies column-reverse to each cell. Exercise
  // that layout on adjacent reports, even though the web list isn't inverted.
  const order = await evaluate(`(() => {
    const findText = text => [...document.querySelectorAll('div,span')].find(e => e.textContent === text);
    const reports = [
      ['Verify release build', 'The release build is ready.'],
      ['Check iPad navigation', 'The iPad split view passed the navigation checks.'],
    ].map(([title, body]) => [findText(title), findText(body), document.querySelector('[aria-label="View task · ' + title + '"]')]);
    return reports.map(([title, body, action], i) => {
      let cell = title;
      while (!cell.parentElement.contains(reports[1-i][0])) cell = cell.parentElement;
      const previous = cell.style.flexDirection;
      cell.style.flexDirection = 'column-reverse';
      try {
        return cell.contains(body) && cell.contains(action) &&
          title.getBoundingClientRect().bottom <= body.getBoundingClientRect().top &&
          body.getBoundingClientRect().bottom <= action.getBoundingClientRect().top;
      } finally {
        cell.style.flexDirection = previous;
      }
    });
  })()`);
  assert.deepEqual(order, [true, true], 'Each inverted cell keeps its heading, report and actions in order');
  checks.push('Adjacent reports stay grouped under native reversed cell layout');
  await wait(`!!document.querySelector('[aria-label="Open session · Submitted"]')`, 'submission status on the session action');
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Submitted"]')`), false);
  assert.equal(await evaluate("document.body.innerText.includes('Long assignment instruction')"), false);
  checks.push('Dispatch links keep submission status and omit long instructions');
  assert.equal(await evaluate("!!document.querySelector('[aria-label=Overview]')"), false);
  await click('Attach'); await bodyIncludes('Multiple assignments');
  await shot('main-assignments');
  await click('Multiple assignments');
  await wait(`document.querySelector('[aria-label="Message"]')?.value.includes('Handle these independent items')`);
  await input('Message', '');
  await input('Message','Compare');
  await click('Attach'); await click('Add to chat'); await click('Add to chat · Check iPad navigation');
  await shot('add-to-chat');
  await click('Done','[role="dialog"]');
  await wait(`document.querySelector('[aria-label="Message"]')?.value.trim() === 'Compare' &&
    !!document.querySelector('[aria-label="Remove reference Check iPad navigation"]')`, 'session reference appended');
  await shot('add-to-chat-draft');
  await click('Remove reference Check iPad navigation');
  await wait(`document.querySelector('[aria-label="Message"]')?.value.trim() === 'Compare' &&
    !document.querySelector('[aria-label="Remove reference Check iPad navigation"]')`, 'remove only the reference');
  await input('Message','');
  await evaluate(`document.querySelector('[aria-label="Message"]').focus()`);
  await call('Input.insertText', {text:'@'});
  await bodyIncludes('Check split view');
  await evaluate(`[...document.querySelectorAll('[role=tab]')].find(e => e.textContent==='Task').click()`);
  await bodyIncludes('Task · Needs attention');
  await click('Check split view');
  await click('Remove reference Check split view');
  checks.push('Task mentions show status and insert a removable reference after filtering by type');
  checks.push('Add to chat keeps the existing draft and returns to the same composer');
  checks.push('Main Agent keeps batch dispatch in the composer menu and inserts an editable draft');
  for (const title of ['Verify release build', 'Check iPad navigation']) {
    for (const action of ['Open session', 'View original', 'View task']) {
      await wait(`${visibleButtons}.some(e => e.getAttribute('aria-label') === '${action} · ${title}')`);
    }
  }
  checks.push('VoiceOver labels identify which report each action belongs to');
  await click('View original · Check iPad navigation'); await bodyIncludes('The selected conversation and draft survived both rotations.');
  const openButton = `${visibleButtons}.find(e => e.closest('[role="dialog"]') && e.textContent.trim()==='Open session')`;
  const buttonTop = () => evaluate(`(${openButton}).getBoundingClientRect().top`);
  await delay(400);
  const top = await buttonTop();
  async function checkSessionAction() {
    await wait(`(() => {
      const button = (${openButton})?.getBoundingClientRect();
      if (!button) return false;
      const sheet = document.querySelector('[data-testid="bottom-sheet"]').getBoundingClientRect();
      return button.width >= 44 && button.height >= 44 && button.top >= sheet.top &&
        button.top - sheet.top < 24 && sheet.right - button.right <= 20 && sheet.right >= button.right;
    })()`, 'Open session has a full touch target at the trailing edge of the sheet header');
  }
  await checkSessionAction();
  await bodyIncludes('Rotation results');
  assert.equal(await evaluate("document.querySelector('[role=dialog]').innerText.includes('### Rotation')"),false);
  await shot('main-original');
  await evaluate(`(() => {
    const scroller = [...document.querySelectorAll('[role="dialog"] *')].find(e =>
      getComputedStyle(e).overflowY === 'auto' && e.scrollHeight > e.clientHeight + 50);
    if (!scroller) throw Error("Expected long preview");
    scroller.scrollTop = scroller.scrollHeight;
    if (!scroller.scrollTop) throw Error("Preview did not scroll");
  })()`);
  await delay(150);
  assert.equal(await buttonTop(), top, 'Open session stays fixed when scrolling');
  await shot('main-original-end');
  for (const [width, height] of [[320, 568], [1024, 768], [393, 852]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await delay(450);
    await checkSessionAction();
    if (width !== 393) await shot('main-original-' + width);
  }
  await click('Close sheet'); await delay(400);
  await click('View task · Check iPad navigation'); await click('Acceptance criteria', '[role="dialog"]'); await bodyIncludes('Keep the conversation and draft on rotation.');
  await checkSessionAction();
  await shot('main-linked-task');
  await evaluate(`window.workDialog = document.querySelector('[role="dialog"]'); true`);
  await click('Preview', '[role="dialog"]');
  await bodyIncludes('The selected conversation and draft survived both rotations.');
  await shot('main-related-preview');
  await click('Back', '[role="dialog"]'); await bodyIncludes('Keep the conversation and draft on rotation.');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home','source-unavailable')`);
  await click('Preview', '[role="dialog"]'); await bodyIncludes('Source unavailable.');
  await click('Back', '[role="dialog"]');
  await bodyIncludes('Keep the conversation and draft on rotation.');
  assert.equal(await evaluate("document.body.innerText.includes('Source unavailable.')"), false);
  await checkSessionAction();
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home','none')`);
  checks.push('Back after a failed preview restores the loaded task even when its endpoint is unavailable');
  assert.equal(await evaluate('window.workDialog?.isConnected'), true, 'Task and source share one native sheet');
  await click('Close sheet'); await delay(400);
  await click('Open session · Check iPad navigation');
  await wait(`document.querySelectorAll('[aria-label="Conversation details"]').length > 1`);
  await delay(400);
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"]')`), false);
  await back(); await bodyIncludes('The iPad split view needs one more check');
  checks.push('Reports open the source session in one tap, with a separate scrollable preview');
  await click('View original · Check iPad navigation'); await delay(400); await tapSheet('Open session');
  const details = `[...document.querySelectorAll('[aria-label="Conversation details"]')].at(-1)`;
  await wait(`document.querySelectorAll('[aria-label="Conversation details"]').length > 1`);
  await delay(400);
  assert.equal(await evaluate("document.body.innerText.includes('Related tasks')"), false);
  await evaluate(`${details}.click()`); await click('Related tasks', '[role="dialog"]');
  await bodyIncludes('No matching tasks');
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(x=>x.textContent==='Ended').click()");
  await bodyIncludes('Verified ·'); await shot('related-ended');
  await call('Emulation.setDeviceMetricsOverride', {width: 320, height: 480, deviceScaleFactor: 2, mobile: true});
  await delay(450);
  const listScroll = `[...document.querySelectorAll('[role="dialog"] *')].find(e =>
    getComputedStyle(e).overflowY === 'auto' && e.clientHeight && e.scrollHeight > e.clientHeight + 50)`;
  await wait(`!!(${listScroll})`, 'related tasks scroll on a small screen');
  const offset = await evaluate(`(() => {
    const list = ${listScroll};
    list.scrollTop = list.scrollHeight;
    return list.scrollTop;
  })()`);
  assert.ok(offset > 0);
  await click('Check iPad navigation', '[role="dialog"]'); await click('Acceptance criteria', '[role="dialog"]'); await bodyIncludes('Keep the conversation and draft on rotation.');
  await click('Back', '[role="dialog"]'); await bodyIncludes('Verified ·');
  assert.equal(await evaluate(`(${listScroll}).scrollTop`), offset, 'Back preserves the related task list offset');
  await call('Emulation.setDeviceMetricsOverride', {width: 393, height: 852, deviceScaleFactor: 2, mobile: true});
  await delay(450);
  await click('Close sheet'); await delay(400); await back();
  await bodyIncludes('The iPad split view needs one more check');
  checks.push('Conversation details keeps related tasks out of chat, filters history and preserves the filter on return');
  checks.push('Main reports preview original dialogue and task criteria in place');
  await click('Task board'); await bodyIncludes('Execution failed'); await back();
  await bodyIncludes('The iPad split view needs one more check'); await back();
  checks.push('Phone opens Main Agent once, links to tasks and returns to Home');
  await bodyIncludes('Home: Multi-host mobile architecture'); await shot('01-home');
  checks.push('Last-used device connects on launch and Home renders populated data');
  await click('Task board'); await bodyIncludes('Execution failed');
  await wait(`document.body.textContent.includes('iOS client · feature/mobile / Review daemon API contracts')`, 'task workspace and session');
  await shot('task-workspaces');
  await click('Check release evidence');
  await bodyIncludes('The iPad test log is missing'); await bodyIncludes('Partially complete');
  await click('Evidence from the follow-up'); await bodyIncludes('The phone log confirms'); await bodyIncludes('Initial assessment');
  checks.push('The task board shows a follow-up review with evidence and its initial verdict');
  await shot('main-board');
  await click('Open session for Check release evidence'); await back();
  await bodyIncludes('The iPad test log is missing');
  await click('Export diagnostics'); await bodyIncludes('Collect the device log');
  await bodyIncludes('The iPad test log is missing');
  await input('Filter tasks','feature/mobile API contracts evidence');
  await wait(`!document.body.innerText.includes('Export diagnostics') && document.body.innerText.includes('The iPad test log is missing')`);
  await input('Filter tasks',''); await bodyIncludes('Collect the device log');
  checks.push('Multiple expanded tasks survive a combined workspace, task and conversation title filter');
  await click('Actions for Check release evidence'); await tapSheet('Close task');
  await bodyIncludes('Wrong revision'); await click('Close sheet'); await delay(400);
  await click('Actions for Check release evidence'); await shot('task-actions'); await tapSheet('Mark complete');
  await bodyIncludes('Completed manually'); await back();
  checks.push('Task actions show conflicts in the sheet and refresh the board on manual completion');
  await click('Main Agent usage'); await bodyIncludes('3,194'); await bodyIncludes('Reminder decisions');
  await click('Foreground inference'); await shot('main-usage');
  await click('Previous day'); await bodyIncludes('No usage recorded'); await click('Today'); await bodyIncludes('2,880'); await back();
  await click('Settings'); await click('Main Agent'); await bodyIncludes('Review results automatically');
  await bodyIncludes('even on unrelated topics');
  await bodyIncludes('extra tokens even with summaries and reminders off');
  checks.push('Review settings disclose the scope and cost of reassessing follow-up dialogue');
  await wait(`${reminders}?.disabled && !${reminders}.checked && !${summaries}.disabled`);
  await evaluate(`${summaries}.click()`);
  await wait(`${summaries}.checked && !${reminders}.disabled`);
  await evaluate(`${reminders}.scrollIntoView({block: 'center'}); ${reminders}.click()`);
  await wait(`${reminders}.checked && !${summaries}.disabled`);
  await shot('main-reminders');
  await evaluate(`${summaries}.click()`);
  await wait(`!${reminders}.checked && ${reminders}.disabled && !${summaries}.disabled`);
  await click('Summary model');
  await click('Release reviewer · gpt-5.3-codex', '[role="dialog"]');
  await wait(`!document.querySelector('[role="dialog"]') && !${summaries}.disabled`);
  await evaluate(`${summaries}.click()`);
  await wait(`${summaries}.checked && !${reminders}.disabled`);
  await evaluate(`${reminders}.click()`);
  await wait(`${reminders}.checked && !${summaries}.disabled`);
  await evaluate(`document.querySelector('[aria-label="Enable Main Agent"]').scrollIntoView({block:'center'})`);
  checks.push('Session reminders require summaries, turn off with them and have a separate daily usage stage');
  await bodyIncludes('Switch runtime'); await shot('main-settings');
  await click('Switch runtime'); await bodyIncludes('Codex · gpt-5.3-codex · high'); await shot('main-runtime');
  await click('Codex · gpt-5.3-codex · high');
  await bodyIncludes('receives 3 text messages');
  assert.equal(await evaluate("document.body.innerText.includes('Handoff method')"), false);
  checks.push('Short conversations transfer directly without a summary picker');
  await bodyIncludes('Codex · gpt-5.3-codex · high');
  assert.equal(await evaluate("document.body.innerText.includes('Summaries and reviews that follow')"), false);
  await bodyIncludes('new main model will decide');
  checks.push('Reminders require an opened main conversation and follow its model even with a fixed summary profile');
  await shot('main-runtime-confirm');
  // Compare actual screen coordinates with the row behind the sheet. The
  // sidebar stays open down to 720pt, but does not reopen until 768pt.
  const alignedSheet = split => `(() => {
    const sheet = document.querySelector('[data-testid="bottom-sheet"]')?.getBoundingClientRect();
    const row = ${visibleButtons}.find(e => !e.closest('[role="dialog"]') &&
      e.textContent.trim() === 'Switch runtime')?.getBoundingClientRect();
    if (!sheet || !row) return false;
    if (!${split}) return sheet.left === 0 && sheet.right === innerWidth;
    return row.left > innerWidth / 5 && Math.abs(row.left - sheet.left) < 1 && Math.abs(row.right - sheet.right) < 1;
  })()`;
  for (const [width, height, split] of [[320, 568, false], [852, 393, true], [1024, 768, true],
    [740, 900, true], [700, 900, false], [740, 900, false], [768, 1024, true]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await wait(alignedSheet(split), 'runtime confirmation aligns with ' + (split ? 'settings' : 'window') + ' at ' + width);
    await delay(250);
    const buttons = await evaluate(`${visibleButtons}.filter(e => e.closest('[role="dialog"]') &&
      (e.getAttribute('aria-label') === 'Back to model selection' || e.textContent === 'Switch'))
      .map(e => { const r = e.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 &&
        r.left >= 0 && r.right <= innerWidth && e.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)) })`);
    assert.deepEqual(buttons, [true, true], 'reachable Back and Switch controls at width ' + width);
    if (width !== 740 && width !== 700) await shot('main-runtime-confirm-' + width);
  }
  await tapSheet('Back to model selection'); await bodyIncludes('Codex · gpt-5.3-codex · medium');
  await wait(alignedSheet(true), 'Back restores the settings-aligned picker');
  await shot('main-runtime-picker-ipad');
  await tapSheet('Close sheet');
  await wait(`!document.querySelector('[role="dialog"]')`, 'picker closed before direct tablet open');
  await click('Switch runtime');
  await wait(alignedSheet(true), 'picker opens aligned on iPad');
  await call('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
  await wait(alignedSheet(false), 'picker returns to full phone width');
  checks.push('Main Agent keeps Back and Switch reachable on small, landscape and tablet screens');
  checks.push('Picker and confirmation follow the settings list through split view resizing and reopening');
  await evaluate(`window.finishMainSwitch = __ZOTIGO_PREVIEW__.holdRuntimeSwitch('home'); true`);
  await tapSheet('Codex · gpt-5.3-codex · high');
  await bodyIncludes('receives 3 text messages');
  await tapSheet('Switch');
  await bodyIncludes('Handing over context to Codex');
  await wait(`!document.querySelector('[role="dialog"]')`, 'main picker closes while the handoff runs');
  assert.equal(await evaluate("__ZOTIGO_PREVIEW__.lastHandoff('home').strategy"), 'direct');
  await shot('main-runtime-progress');
  await back(); await click('Main Agent');
  await bodyIncludes('Handing over context to Codex');
  await evaluate('window.finishMainSwitch()');
  await bodyIncludes('Switch runtime');
  await bodyIncludes('Codex · gpt-5.3-codex · high');
  await back(); await back();
  checks.push('Main Agent shows the pending handoff after navigation and refreshes its current model');
  checks.push('Main Agent keeps board details across session navigation and switches usage days');
  await click('Activity view'); await bodyIncludes('Unread'); await bodyIncludes('Search all sessions');
  const selectActivity = name => evaluate(`[...document.querySelectorAll('[role=tab]')].find(x=>x.textContent.includes('${name}')).click()`);
  await selectActivity('To do'); await bodyIncludes('Review release notes');
  await click('In an hour'); await selectActivity('Later');
  await click('Bring back'); await selectActivity('Recent');
  checks.push('Snooze and restore an outstanding request in Activity');
  await wait(`!document.body.innerText.includes('Fix keyboard safe-area handling · 4')`, 'unpinned Channel hidden by default');
  await click('Channel sessions in activity view'); await click('All sessions');
  await bodyIncludes('Fix keyboard safe-area handling · 4');
  assert.equal(await evaluate(`document.body.innerText.includes("Main Agent")`), false,
    'the active main conversation stays out of Activity');
  checks.push('Activity omits the dedicated Main Agent session even with all channels shown');
  assert.equal(await evaluate("document.body.innerText.includes('Pick up where you left off')"), false);
  await shot('01-activity');
  checks.push('Legacy reading positions stay out of Recent');
  await click('Channel sessions in activity view'); await click('Pinned only');
  await bodyIncludes('Implement persistent drafts');
  await click('Implement persistent drafts');
  await wait(`[...document.querySelectorAll('[role="alert"]')].some(e => e.textContent.includes('Session error') && e.textContent.includes('Model provider refused this request: example explanation.'))`, 'failed turn shows the session error heading and provider explanation');
  await shot('01a-provider-refusal');
  await click('Conversation details'); await bodyIncludes('Browse files');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.startsWith('Subagents'))`), false, 'no subagent entry without threads');
  await click('Close sheet'); await delay(400);
  await back(); await bodyIncludes('Search all sessions');
  await click('Search all sessions');
  await wait(`!!document.querySelector('[aria-label="Search sessions and projects"]')`, 'return to full catalog search');
  await input('Search sessions and projects', 'handling · 8');
  await bodyIncludes('Fix keyboard safe-area handling · 8');
  await click('Clear'); await bodyIncludes('Home: Multi-host mobile architecture');
  checks.push('Activity filters Channel sessions, opens conversations and finds older sessions through search');
  await click('Switch device'); await bodyIncludes('Work Linux'); await shot('01b-device-switcher');
  // A device that does not answer must not trap the user: every row stays usable while it connects.
  await evaluate(`__ZOTIGO_PREVIEW__.fault('work','unreachable')`);
  await click('Switch device: Work Linux'); await bodyIncludes('Connecting…'); await shot('01c-device-connecting');
  assert.deepEqual(await evaluate(`${visibleButtons}.filter(e => (e.getAttribute('aria-label') || '').startsWith('Switch device: ')).map(e => e.getAttribute('aria-disabled'))`), [null, null], 'device rows stay enabled while one is connecting');
  await click('Switch device: Home Mac Studio');
  await wait(`!document.body.innerText.includes('Connecting…') && !document.body.innerText.includes('Manage devices')`, 'choosing the current device abandons the attempt and closes the switcher');
  await bodyIncludes('Home: Multi-host mobile architecture');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('work','none')`);
  checks.push('An unreachable device does not block switching: rows stay enabled and the current device keeps working');
  await click('Switch device'); await bodyIncludes('Work Linux');
  await click('Add device'); await bodyIncludes('Daemon address'); await click('Cancel');
  await click('Settings'); await bodyIncludes('Model profiles'); await shot('02-settings');
  await click('Scheduled');
  await bodyIncludes('Recurring 2'); await bodyIncludes('One-time 1'); await bodyIncludes('Review release notes');
  assert.equal(await evaluate("document.body.innerText.includes('Release check #21')"), false);
  await shot('02-schedules-current');
  await click('Review release notes'); await bodyIncludes('Check the release notes before launch.');
  await bodyIncludes('Zotigo · Release reviewer');
  checks.push('Schedule details show the display name for the stored workspace profile');
  await shot('02-schedule-display-name');
  await click('Close sheet'); await delay(400);
  const selectScheduleTab = async label => {
    await evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e => e.textContent === ${JSON.stringify(label)}).click()`);
  };
  await selectScheduleTab('Completed 21');
  await bodyIncludes('Release check #21'); await bodyIncludes('1 / 2'); await shot('02-schedules-completed');
  await click('Next page'); await bodyIncludes('2 / 2'); await bodyIncludes('Release check #1');
  assert.equal(await evaluate("document.body.innerText.includes('Release check #21')"), false);
  await shot('02-schedules-last-page');
  await click('Previous page'); await bodyIncludes('Release check #21');
  await selectScheduleTab('Current 3'); await bodyIncludes('Daily issue summary');
  await back(); await bodyIncludes('Model profiles');
  checks.push('Scheduled groups current tasks, opens details and pages through completed tasks');
  await click('Home Mac Studio'); await bodyIncludes('Choose where you want to work.');
  await click('Edit Work Linux'); await bodyIncludes('Remove device'); await shot('02a-edit-device');
  await click('Add HTTP header');
  await input('Header name', 'CF-Access-Client-Id');
  await input('Header value', 'fixture-client');
  await click('Save device');
  await click('Edit Work Linux');
  await wait(`document.querySelector('[aria-label="Header name"]')?.value === 'cf-access-client-id'`, 'saved gateway header');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Header value"]').value`), '');
  await click('Add HTTP header');
  await shot('02a-gateway-headers');
  await click('Cancel');
  await click('Edit Work Linux');
  await click('Remove header');
  await click('Save device');
  await click('Edit Work Linux');
  checks.push('Saved gateway headers can be edited and removed without revealing their stored values');
  // A half-typed address must leave the form usable and explain itself on save.
  await input('Daemon address', 'not a url'); await bodyIncludes('Save device');
  await click('Save device'); await wait(`[...document.querySelectorAll('[role="alert"]')].some(e => e.getClientRects().length && e.textContent.trim())`, 'invalid address is reported');
  await click('Cancel');
  // A wrong token for the current device is reported and the device stays
  // connected; the right token switches to a fresh connection.
  await click('Edit Home Mac Studio'); await input('Daemon token', 'wrong-token'); await click('Save device');
  await wait(`document.body.innerText.includes('Fixture: daemon token is invalid.')`, 'a wrong token is reported');
  assert.ok(await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Switch device: Home Mac Studio')`), 'the Devices screen stays open');
  await shot('02a-wrong-token');
  // The wrong token was not stored: the form still holds the working one.
  await click('Edit Home Mac Studio');
  await wait(`document.querySelector('[aria-label="Daemon token"]')?.value === 'fixture-token'`, 'a rejected token is not saved');
  await click('Cancel');
  await click('Edit Home Mac Studio'); await input('Daemon token', 'fixture-token'); await click('Save device');
  await wait(`!document.body.innerText.includes('Fixture: daemon token is invalid.') && !document.body.innerText.includes('Connecting…')`, 'the right token reconnects');
  await bodyIncludes('Choose where you want to work.');
  checks.push('Editing the current device keeps it connected until the new token answers; a wrong token is reported and not saved');
  await back();
  await back(); await bodyIncludes('Home: Multi-host mobile architecture');
  await click('Settings'); await bodyIncludes('Model profiles');
  // Each Settings row leads to a screen titled with the same words.
  for (const row of ['Model profiles', 'Favorite models', 'Runtime status']) {
    await click(row);
    await wait(`[...document.querySelectorAll('[role="heading"]')].some(e => e.getClientRects().length && e.textContent.trim() === ${JSON.stringify(row)})`, 'screen titled ' + row);
    if (row === "Favorite models") {
      await bodyIncludes("shared across devices");
      await click("Add favorite");
      await wait(`${visibleButtons}.filter(e => e.textContent.trim() === 'Add favorite').length >= 2`, "add favorite sheet");
      await evaluate(`${visibleButtons}.filter(e => e.textContent.trim() === 'Add favorite').at(-1).click()`);
      await wait(`!!document.querySelector('[aria-label^="Remove favorite"]')`, "favorite added");
      await shot("02b-favorites");
      await click("Add favorite"); await bodyIncludes("Already added");
      assert.equal(await evaluate(`[...document.querySelectorAll('[role="tab"]')].some(e => e.textContent === 'Favorites')`), false);
      await click("high");
      await evaluate(`${visibleButtons}.filter(e => e.textContent.trim() === 'Add favorite').at(-1).click()`);
      await wait(`document.querySelectorAll('[aria-label^="Remove favorite"]').length === 2`, "different efforts can be saved");
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('[aria-label^="Remove favorite"]')].map(e => e.getAttribute("aria-label"))`),
        ["Remove favorite gpt-5.3-codex · medium", "Remove favorite gpt-5.3-codex · high"], "remove labels distinguish effort");
      for (const count of [1, 0]) {
        await evaluate(`document.querySelector('[aria-label^="Remove favorite"]').click()`);
        await wait(`document.querySelectorAll('[aria-label^="Remove favorite"]').length === ${count}`, "favorite removed");
      }
      checks.push("Adding favorites excludes duplicates and supports distinct efforts");
      await click("Model profiles"); await click("Release reviewer");
      await input("Display name", "Team reviewer"); await shot("02b-profile-edit");
      await click("Save"); await bodyIncludes("Team reviewer"); await back();
      await click("Add favorite");
      await wait(`[...document.querySelectorAll('[role="dialog"] [role="tab"]')].some(e => e.textContent === 'Zotigo')`);
      await evaluate(`[...document.querySelectorAll('[role="dialog"] [role="tab"]')].find(e => e.textContent === "Zotigo").click()`);
      await bodyIncludes("Team reviewer"); await shot("02b-profile-picker");
      await click("Close sheet"); await delay(400);
      checks.push("Returning from profile editing refreshes the favorite picker label");
    }
    if (row === "Model profiles") {
      await bodyIncludes("Web search");
      await click("Search provider"); await click("DeepSeek"); await click("Save");
      await bodyIncludes("Enter a DeepSeek API key or set DEEPSEEK_API_KEY on this host.");
      await input("DeepSeek API key", "fixture-search-key"); await click("Save");
      await bodyIncludes("Clear saved DeepSeek API key");
      // Only the provider in use shows its key until another has an unsaved change.
      assert.equal(await evaluate(`!!document.querySelector('[aria-label="Tavily API key"]')`), false, 'an unused provider hides its key');
      await input("DeepSeek API key", "   "); await click("Save");
      await wait(`document.querySelector('[aria-label="DeepSeek API key"]')?.value === ''`, "same-revision save cleared the password field");
      await evaluate("document.querySelector('[aria-label=\"Clear saved DeepSeek API key\"]').click()");
      await click("Search provider"); await click("Tavily");
      await bodyIncludes("The saved key is removed when you save.");
      await shot("02b-search-settings-pending");
      await click("Save");
      await bodyIncludes("Clear saved Tavily API key");
      await click("Search provider"); await click("DeepSeek");
      await wait("!document.querySelector('[aria-label=\"Clear saved DeepSeek API key\"]')", "inactive DeepSeek credential was cleared");
      await click("Cancel");
      await bodyIncludes("Clear saved Tavily API key");
      checks.push("Changing the search provider can clear the previous provider’s credential and keep the selected one; a pending clear stays visible");
      await shot("02b-search-settings");
    }
    await back();
  }
  // Usage reads the same daemon endpoints as Desktop; a tap on a day narrows the period below.
  await click('Usage'); await bodyIncludes('All time'); await bodyIncludes('Peak day'); await shot('02b-usage');
  const usageTab = async label => evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e => e.textContent.trim() === ${JSON.stringify(label)}).click()`);
  await bodyIncludes('Unassigned'); await bodyIncludes('studio-backup'); await bodyIncludes('gpt-5.3-codex · Codex');
  await evaluate(`[...document.querySelectorAll('div')].find(e=>e.textContent.trim()==='By profile')?.scrollIntoView({block:'center'})`);
  await delay(350); await shot('02b-usage-profiles');
  await usageTab('By model'); await bodyIncludes('claude-opus-4');
  await usageTab('By profile'); await bodyIncludes('studio-primary');
  checks.push('Usage defaults to profiles, distinguishes duplicate labels, Codex and unassigned usage, and switches both ways');
  const day = await evaluate(`(() => { const cells = [...document.querySelectorAll('svg rect[aria-label]')]; const cell = cells[cells.length - 3]; for (const type of ['pointerdown','mousedown','pointerup','mouseup','click']) cell.dispatchEvent(new MouseEvent(type, { bubbles: true })); return cell.getAttribute('aria-label'); })()`);
  await wait(`!!document.querySelector('[aria-label="Clear chart selection"]')`, 'a tapped day becomes the period');
  assert.ok(await evaluate(`document.body.innerText.includes(${JSON.stringify(day)} + ' · ')`), 'period summary names the tapped day ' + day);
  await back();
  checks.push('Usage shows totals and the year chart; tapping a day narrows period details to it');
  // The connected daemon can be updated from the phone, as from Desktop.
  // The last check is five hours old: opening checks again. A failed check
  // is reported with Refresh, which recovers without checking again.
  await evaluate(`__ZOTIGO_PREVIEW__.failUpdate('home', 'check'); true`);
  await click('Versions and updates'); await bodyIncludes('Service unavailable');
  await click('Refresh'); await bodyIncludes('Available: 0.0.5-dev.8');
  await wait(`!document.body.innerText.includes('Service unavailable')`, 'Refresh clears the failed check');
  await wait(`${visibleButtons}.some(e => e.textContent.trim() === 'Update now' && e.getAttribute('aria-disabled') !== 'true')`, 'Refresh recovers from a failed check');
  await back();
  // An immediate check can batch both busy transitions into one render.
  // The reader must still resume with a fresh GET after the check.
  await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home'); window.openingCalls = []; true`);
  await click('Versions and updates');
  await wait(`(window.openingCalls.push(...__ZOTIGO_PREVIEW__.updateCalls('home')), window.openingCalls.join(',').includes('status,check,status'))`, 'an immediate check restarts the status reader');
  await back();
  // Opening again checks again, and actions wait for that check, as on Desktop.
  await evaluate(`__ZOTIGO_PREVIEW__.expireUpdateCheck('home'); window.releaseCheck = __ZOTIGO_PREVIEW__.holdUpdate('home', 'check'); __ZOTIGO_PREVIEW__.updateCalls('home'); true`);
  await click('Versions and updates'); await bodyIncludes('0.0.5-dev.7'); await bodyIncludes('Available: 0.0.5-dev.8');
  await wait(`__ZOTIGO_PREVIEW__.updateCalls('home').includes('check')`, 'opening checks a stale result');
  const updateButton = `${visibleButtons}.find(e => e.textContent.trim() === 'Update now')`;
  assert.equal(await evaluate(`${updateButton}?.getAttribute('aria-disabled')`), 'true', 'Update waits for the automatic check');
  // Background and back while the check is still in flight (React Native
  // Web's AppState follows the page's visibility): still waiting for it.
  await evaluate(`(() => { window.setVisibility = (state) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state }); document.dispatchEvent(new Event('visibilitychange')); }; setVisibility('hidden'); return true; })()`);
  await delay(500);
  await evaluate(`setVisibility('visible'); true`);
  await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home'); true`);
  await delay(1500);
  // The check is an action like any other: until it answers, the screen
  // stays busy and its reader waits.
  const returned = await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home')`);
  assert.equal(await evaluate(`${updateButton}?.getAttribute('aria-disabled')`), 'true', 'returning from the background does not skip the pending check');
  assert.deepEqual(returned.filter(c => c === 'check'), [], 'the check in flight is not sent again: ' + returned.join(','));
  await evaluate(`window.releaseCheck(); true`);
  await wait(`!!${updateButton} && ${updateButton}.getAttribute('aria-disabled') !== 'true'`, 'Update is available once the check answered');
  await shot('02f-daemon-update');
  await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home')`);
  await click('Update channel'); await tapSheet('Git branch');
  await input('Branch name', '../bad'); await bodyIncludes('Enter a valid branch name');
  await input('Branch name', ' feature/direct-entry ');
  await shot('02f-branches');
  assert.deepEqual(await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home').filter(c=>c!=='status')`), []);
  await tapSheet('Save and check'); await bodyIncludes('feature/direct-entry'); await delay(400);
  assert.deepEqual(await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home').filter(c=>c!=='status')`), ['channel','check']);
  await click('Update channel'); await tapSheet('Git branch');
  await wait(`document.querySelector('[aria-label="Branch name"]')?.value === 'feature/direct-entry'`);
  await tapSheet('Update channel'); await tapSheet('Development'); await delay(400);
  checks.push('Git branch entry validates locally, skips listings and saves only on explicit confirmation');
  // Cancel while it waits: one request, however often it is tapped; the
  // update stays prepared. As the daemon, an accepted cancel answers
  // "waiting" and its worker returns to "ready" afterwards: the button stays
  // disabled until a read shows that.
  await evaluate(`__ZOTIGO_PREVIEW__.waitUpdate('home', true); window.releaseCancel = __ZOTIGO_PREVIEW__.holdUpdate('home', 'cancel'); true`);
  await click('Update now'); await bodyIncludes('Cancel waiting');
  await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home'); window.holdRead = __ZOTIGO_PREVIEW__.holdUpdate('home', 'status'); true`);
  await click('Cancel waiting'); await click('Cancel waiting');
  await evaluate(`window.releaseCancel(); true`);
  await delay(300);
  const cancelButton = `${visibleButtons}.find(e => e.textContent.trim() === 'Cancel waiting')`;
  assert.equal(await evaluate(`${cancelButton}?.getAttribute('aria-disabled')`), 'true', 'an accepted cancel keeps the button disabled while the phase is still waiting');
  await click('Cancel waiting');
  assert.deepEqual(await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home').filter(c => c === 'cancel')`), ['cancel'], 'a cancel is sent once');
  await evaluate(`window.holdRead(); true`);
  await wait(`!!${updateButton} && ${updateButton}.getAttribute('aria-disabled') !== 'true'`, 'a cancelled wait offers Update again');
  // Again, with the cancel answer arriving only after the reads showed "ready":
  // that late answer must not bring "Cancel waiting" back.
  await click('Update now'); await bodyIncludes('Cancel waiting');
  await evaluate(`window.releaseCancel = __ZOTIGO_PREVIEW__.holdUpdate('home', 'cancel'); true`);
  await click('Cancel waiting');
  await wait(`!!${updateButton} && ${updateButton}.getAttribute('aria-disabled') !== 'true'`, 'the reads show the cancelled wait');
  await evaluate(`window.releaseCancel(); true`);
  await delay(800);
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.trim() === 'Cancel waiting')`), false, 'a late cancel answer does not bring back the waiting state');
  await evaluate(`__ZOTIGO_PREVIEW__.waitUpdate('home', false); true`);
  // Applying walks through three phases two seconds apart; allow for slow
  // headless timers. After the apply, three reads follow the update to its
  // end and the fourth is the screen reading again once the update is over:
  // look right after that one, before the next 15-second look could correct
  // anything an earlier check result had overwritten.
  await evaluate(`__ZOTIGO_PREVIEW__.updateCalls('home'); window.applied = []; true`);
  await click('Update now');
  await wait(`(window.applied.push(...__ZOTIGO_PREVIEW__.updateCalls('home')), window.applied.slice(window.applied.indexOf('apply') + 1).filter(c => c === 'status').length >= 4 && window.applied.includes('apply'))`, 'the screen reads again after the update', 30000);
  // Watched for a while rather than at one instant: headless timers are slow.
  for (const until = Date.now() + 6000; Date.now() < until; await delay(250))
    assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.trim() === 'Update now')`), false, 'an earlier check result does not overwrite the installed version');
  await bodyIncludes('Update completed'); await bodyIncludes('0.0.5-dev.8');
  await wait(`${visibleButtons}.some(e => e.textContent.trim() === 'Check for updates')`, 'an updated daemon offers a new check');
  assert.equal(await evaluate(`document.body.innerText.split('Update completed').length - 1`), 1, 'completion is shown once, by the phase row, not as a lingering notice');
  await back();
  checks.push('The connected daemon shows its version and installs an available update from the phone');
  // Channels show the progress detail Desktop configures, in the app's words.
  await click('Channels'); await bodyIncludes('Development bot');
  await bodyIncludes('Detailed: tool arguments and interim replies');
  await click('Feishu COT domain');
  await wait(`${visibleButtons}.find(e => e.textContent.trim() === 'Save')?.getAttribute('aria-disabled') === 'true'`, 'unchanged COT domain cannot overwrite another device');
  await input('Feishu COT domain', 'cot.example.org');
  await shot('02d-channel-domain'); await click('Save'); await bodyIncludes('cot.example.org');
  await click('Mobile client review'); await bodyIncludes('Follow the connection (Detailed: tool arguments and interim replies)');
  await bodyIncludes('Using the bot default.');
  await click('Runtime'); await click('Zotigo · Workspace default');
  await bodyIncludes('Set for this group.');
  await click('Runtime'); await click('Inherit');
  await bodyIncludes('Using the bot default.');
  checks.push('A group can override the bot runtime and restore inheritance');
  await shot('02c-channel-progress'); await back(); await back();
  checks.push('Channels show the connection progress detail and a group following it');
  await click('Files'); await click('README.md'); await bodyIncludes('Zotigo mobile');
  const editor = `document.querySelector('[aria-label="File content"]')`;
  const editButton = `${visibleButtons}.find(e => e.textContent.trim() === 'Edit')`;
  const saveDisabled = `${visibleButtons}.find(e => e.textContent.trim() === 'Save')?.getAttribute('aria-disabled') === 'true'`;
  await wait(`!!${editButton} && !${editor} && !document.body.innerText.includes('# Zotigo mobile')`, 'formatted Markdown without an editor');
  await bodyIncludes('Markdown'); await bodyIncludes('const status');
  await wait(`!!document.querySelector('[aria-label="Preview image"]')`, 'relative Markdown image');
  await shot('02a-file-markdown');
  await click('Preview image'); await click('Close image preview');
  await click('View diagram'); await click('Close diagram');
  await evaluate(`[...document.querySelectorAll('span')].find(e => e.textContent === 'connection code').click()`);
  await bodyIncludes('export function connect'); await shot('02a-file-code'); await back();
  await click('Edit'); await wait(`${editor}?.value.startsWith('# Zotigo mobile') && ${saveDisabled}`, 'unchanged Markdown source');
  await shot('02a-file-edit');
  await click('Cancel'); await wait(`!${editor}`, 'clean cancel');
  // RN Web's Alert is a no-op. Capture the same native choices and invoke their handlers.
  await evaluate(`window.originalAlert = __ZOTIGO_PREVIEW__.Alert.alert; __ZOTIGO_PREVIEW__.Alert.alert = (title, _, actions) => { window.discardDialog = {title, actions} }`);
  async function discardChoice(label) {
    await click('Cancel');
    await wait(`window.discardDialog?.title === 'Discard unsaved changes?'`, 'dirty cancel asks first');
    await evaluate(`window.discardDialog.actions.find(b => b.text === ${JSON.stringify(label)}).onPress?.(); window.discardDialog = undefined`);
  }
  await click('Edit'); await input('File content', '# Unsaved draft');
  await discardChoice('Keep editing'); assert.equal(await evaluate(`${editor}.value`), '# Unsaved draft');
  await discardChoice('Discard'); await bodyIncludes('Zotigo mobile');
  await click('Edit'); await input('File content', '# Saved preview');
  await click('Save'); await bodyIncludes('Saved to daemon.');
  await wait(`!${editor} && document.body.innerText.includes('Saved preview') && !document.body.innerText.includes('# Saved preview')`, 'saved content is rendered');
  await click('Edit'); await input('File content', 'Do not lose this draft');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home', 'save-conflict')`); await click('Save');
  await bodyIncludes('The remote file changed'); await wait(`${editor}.value === 'Do not lose this draft' && ${saveDisabled}`, 'conflict preserves draft');
  await shot('02a-file-conflict'); await discardChoice('Discard');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home', 'none'); __ZOTIGO_PREVIEW__.Alert.alert = window.originalAlert`);
  await click('Reload remote'); await wait(`!!${editButton}`, 'reload clears conflict');
  await click('Parent directory'); await click('notes.txt'); await bodyIncludes('Read-only file');
  await wait(`!${editButton} && !${editor} && document.body.innerText.includes('  Keep this indentation.')`, 'read-only plain text keeps spaces');
  await click('Parent directory'); await click('large.txt'); await bodyIncludes('131,072');
  await wait(`!${editButton} && !${editor}`, 'large text preview has no edit action');
  checks.push('Markdown, relative links and images, source, cancel, save, conflict, reload and read-only limits');
  await click('Parent directory'); await bodyIncludes('preview.png'); await shot('02a-files'); await back();
  await back();
  checks.push('Device switcher offers add/manage; Settings rows match their destination titles; devices and files use list rows');
  const ungrouped = await evaluate(`(() => { const all = ${visibleButtons}; const labels = all.map(e => e.getAttribute('aria-label')); const projects = labels.indexOf('Collapse Projects'); const from = labels.indexOf('Collapse Ungrouped sessions'); return { projects, from, recent: labels.includes('Collapse Recent'), rows: all.slice(from + 1).map(e => e.innerText.split(String.fromCharCode(10)).join(' | ')) }; })()`);
  assert.equal(ungrouped.recent, false, 'Home has no Recent section; Activity lists recent conversations');
  assert.ok(ungrouped.projects >= 0 && ungrouped.from > ungrouped.projects, 'Ungrouped sessions follow Projects');
  assert.ok(ungrouped.rows.some(row => row.startsWith('Home: Fix keyboard safe-area handling · 4 | 1d')), 'Conversations outside projects stay reachable: ' + ungrouped.rows.join(' / '));
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'New project')`), true, 'New project is reachable from Home');
  checks.push('Home lists projects, then conversations outside any project; recent conversations live in Activity');
  // Session 1 (in the iOS client workspace) asks a question; its title has no " · n" suffix.
  await evaluate(`(() => { const e = ${visibleButtons}.find(e => e.textContent.trim().split(String.fromCharCode(10))[0] === 'Review daemon API contracts' || /^Review daemon API contracts(?! ·)/.test(e.textContent.trim())); e.scrollIntoView({block:'center'}); e.click(); })()`);
  await bodyIncludes('如果现在能瞬间到一个地方待半天，你想去哪儿？');
  await click('海边听浪');
  await shot('02e-async-question');
  await click('Submit answer');
  await bodyIncludes('Answered question');
  await wait(`!${visibleButtons}.some(e => e.textContent.trim() === 'Submit answer')`);
  await back();
  checks.push('Async question can be answered during its turn');
  // A new conversation offers the same attachment sources as a conversation.
  await click('New conversation');
  await evaluate(`window.releaseFavorites = __ZOTIGO_PREVIEW__.holdFavoriteRead('home'); __ZOTIGO_PREVIEW__.takeRequests('/config/models/favorites')`);
  await click('gpt-5.3-codex');
  await wait(`__ZOTIGO_PREVIEW__.takeRequests('/config/models/favorites') > 0`, 'picker requests favorites');
  await click('high');
  await evaluate(`window.releaseFavorites([{agent:'zotigo', profile:'balanced'}])`);
  await delay(350);
  await wait(`[...document.querySelectorAll('[role="radio"][aria-checked="true"]')].some(e => e.textContent === 'high')`, 'delayed favorites leave the selected effort visible');
  await click('Use gpt-5.3-codex');
  await bodyIncludes('gpt-5.3-codex · high');
  checks.push("A delayed favorites response preserves a manual effort choice");
  await click('Attach');
  for (const source of ['Photo library', 'Camera', 'Choose file'])
    await wait(`${visibleButtons}.some(e => e.textContent.trim().startsWith(${JSON.stringify(source)}))`, 'new conversation offers ' + source);
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.trim() === 'Choose video')`), false);
  await shot('02-new-session-attach');
  await click('Add to chat'); await click('Add to chat · Check iPad navigation');
  await click('Done','[role="dialog"]'); await click('Remove reference Check iPad navigation');
  await click('Attach');
  checks.push('A new conversation can add and remove references without being created');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await delay(400);
  await back();
  await bodyIncludes('Home: Multi-host mobile architecture');
  checks.push('New conversation offers photos, videos, camera and files, like a conversation');
  await click('Implement persistent drafts');
  await bodyIncludes('Latest draft saved');
  await click('Attach'); await click('Add to chat'); await click('Add to chat · Check iPad navigation');
  await click('Done','[role="dialog"]'); await click('Remove reference Check iPad navigation');
  await bodyIncludes('Latest draft saved');
  checks.push('A regular conversation accepts a session reference without opening Main Agent');
  await bodyIncludes('Load earlier messages');
  assert.equal(await evaluate(`document.body.innerText.includes('Synced draft')`), false);
  await shot('02f-short-history');
  await click('Load earlier messages');
  await bodyIncludes('Earlier draft history');
  await bodyIncludes('Synced draft 0');
  checks.push('A short history page defers synced answers and loads their original turn on tap');
  await click('gpt-5.3-codex');
  await wait(`[...document.querySelectorAll('[role="tab"]')].some(e => e.textContent === 'Zotigo')`, 'idle session offers a second runtime');
  await evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e => e.textContent === 'Zotigo').click()`);
  await tapSheet('Continue with balanced');
  await bodyIncludes('Handoff method');
  await bodyIncludes('Zotigo · balanced');
  const selectedMethod = `document.querySelector('[role="dialog"] [role="radio"][aria-checked="true"]')?.textContent`;
  await wait(`${selectedMethod}?.startsWith('Summarize with the current model')`, 'source selected');
  await shot('ordinary-runtime-confirm');
  await tapSheet('Back to model selection');
  await bodyIncludes('Continue with balanced');
  await wait(`[...document.querySelectorAll('[role="tab"]')].some(e => e.textContent === 'Zotigo' && e.getAttribute('aria-selected') === 'true')`);
  checks.push('Back preserves the pending choice and runtime tab');
  await click('Close sheet'); await delay(400);
  await bodyIncludes('gpt-5.3-codex');
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/sessions/session-2/runtime')`), 0);
  checks.push('Closing the picker leaves the original model untouched');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home', 'runtime-rejected')`);
  await click('gpt-5.3-codex');
  await wait(`[...document.querySelectorAll('[role="tab"]')].some(e => e.textContent === 'Zotigo')`);
  await evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e => e.textContent === 'Zotigo').click()`);
  await tapSheet('Continue with balanced');
  await bodyIncludes('Handoff method');
  await tapSheet('Switch');
  await bodyIncludes('Couldn’t generate the summary.');
  await shot('ordinary-runtime-failed');
  await click('View error details'); await bodyIncludes('The model service could not complete');
  const failed = await evaluate(`__ZOTIGO_PREVIEW__.lastHandoff('home')`);
  assert.equal(failed.strategy, 'source');
  await click('Retry');
  await bodyIncludes('Another summary request may incur');
  await wait(`${selectedMethod}?.startsWith('Summarize with the current model')`, 'retry preserves method');
  await tapSheet('Cancel');
  await wait(`!document.querySelector('[role="dialog"]')`);
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/sessions/session-2/runtime')`), 1);
  checks.push('A failed summary leaves Codex active. Retrying needs fresh confirmation and never replays a write');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home', 'runtime-preview-failed')`);
  await click('Choose another method'); await bodyIncludes('Couldn’t load handoff details');
  await wait(`${visibleButtons}.some(e => e.closest('[role="dialog"]') && e.textContent === 'Switch' && e.getAttribute('aria-disabled') === 'true')`);
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home', 'none')`);
  await tapSheet('Retry');
  await bodyIncludes('Handoff method');
  await bodyIncludes('Zotigo · balanced');
  await click('Summarize with the new model', '[role="dialog"]');
  await wait(`${selectedMethod}?.startsWith('Summarize with the new model')`);
  await evaluate(`window.releaseSwitch = __ZOTIGO_PREVIEW__.holdRuntimeSwitch('home'); true`);
  await tapSheet('Switch');
  await bodyIncludes('Cancel switch');
  const retried = await evaluate(`__ZOTIGO_PREVIEW__.lastHandoff('home')`);
  assert.equal(retried.strategy, 'target');
  assert.notEqual(retried.operation_id, failed.operation_id);
  await click('Cancel switch');
  await bodyIncludes('Cancelling…');
  await evaluate('window.releaseSwitch()');
  await bodyIncludes('Switch cancelled.');
  await click('Dismiss');
  await wait(`!document.body.innerText.includes('Switch cancelled.')`);
  checks.push('Failed preview disables Switch, reselection keeps the target and cancellation waits for the original operation');
  await evaluate(`window.releaseSwitch = __ZOTIGO_PREVIEW__.holdRuntimeSwitch('home'); true`);
  await click('gpt-5.3-codex');
  await wait(`[...document.querySelectorAll('[role="tab"]')].some(e => e.textContent === 'Zotigo')`);
  await evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e => e.textContent === 'Zotigo').click()`);
  await tapSheet('Continue with balanced');
  await bodyIncludes('Handoff method');
  await click('Skip the new summary', '[role="dialog"]');
  await tapSheet('Switch');
  await wait(`__ZOTIGO_PREVIEW__.lastHandoff('home').strategy === 'existing_context'`);
  await bodyIncludes('Handing over context to Zotigo · balanced');
  await delay(500);
  await shot('ordinary-runtime-progress');
  await click('Conversation details');
  await tapSheet('Close sheet');
  await wait(`!document.querySelector('[role="dialog"]')`, 'the details sheet closes during a handoff');
  checks.push('Conversation details remain dismissible during handoff');
  await input('Message', 'Draft across handoff');
  await wait(`document.querySelector('[aria-label="Send"][aria-disabled="true"]') !== null`, 'send stays disabled');
  await back(); await bodyIncludes('Implement persistent drafts');
  await click('Implement persistent drafts');
  await bodyIncludes('Handing over context to Zotigo · balanced');
  await evaluate('window.releaseSwitch()');
  await bodyIncludes('Profile changed to balanced');
  await wait(`document.querySelector('[aria-label="Message"]')?.value === 'Draft across handoff'`, 'draft retained');
  await wait(`document.querySelector('[aria-label="Send"]:not([aria-disabled="true"])') !== null`, 'send is available');
  await input('Message', '');
  checks.push('A draft survives navigation and is ready for manual sending on completion');
  await wait(`!document.body.innerText.includes('Handing over context')`);
  await back();
  checks.push('Runtime handoff survives leaving the conversation and returning before completion');
  await click('Collapse Zotigo Mobile');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'New conversation in iOS client · feature/mobile')`), false);
  await shot('02b-project-collapsed');
  await click('Expand Zotigo Mobile'); await click('Collapse iOS client · feature/mobile');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Expand iOS client · feature/mobile')`), true);
  await click('Collapse Zotigo Mobile'); await click('Expand Zotigo Mobile');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Expand iOS client · feature/mobile')`), true);
  await click('Expand iOS client · feature/mobile'); await shot('02c-tree-expanded');
  checks.push('Project and workspace branches collapse independently and retain nested state');
  await click('Zotigo Mobile options'); await bodyIncludes('iOS client · feature/mobile'); await shot('03-project');
  // A long source list can be searched by name, path or remote URL (as on Desktop).
  await click('New workspace'); await bodyIncludes('Search name, remote URL or local path');
  await input('Search name, remote URL or local path', 'zotigo/docs');
  await wait(`document.body.innerText.includes('/workspace/docs') && !document.body.innerText.includes('/workspace/design')`, 'search keeps the matching source only');
  await input('Search name, remote URL or local path', 'no-such-source');
  await bodyIncludes('No matching sources.'); await shot('03a-source-search');
  await click('Cancel'); await bodyIncludes('iOS client · feature/mobile');
  checks.push('New workspace searches project sources by remote URL and reports no match');
  await click('iOS client · feature/mobile'); await bodyIncludes('Home: Multi-host mobile architecture'); await shot('04-workspace'); checks.push('Project and workspace navigation retain scoped session list');
  await click('Home: Multi-host mobile architecture');
  await wait(`__ZOTIGO_PREVIEW__.snapshot('home').activeStreams === 1`);
  await bodyIncludes('Approval required'); await shot('05-conversation');
  await bodyIncludes('Requested by subagent Architecture review');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.startsWith('Subagents'))`), false, 'no standalone subagent button in the timeline');
  const motion = value => call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
  await motion('reduce');
  await click('Conversation details');
  await wait(`${visibleButtons}.some(e => e.closest('[role="dialog"]') && e.textContent.trim() === 'Subagents2')`, 'two threads for three rounds');
  await bodyIncludes('Mark as unread');
  await tapSheet('Subagents');
  await tapSheet('Architecture review');
  await bodyIncludes('Web activity · Running');
  await tapSheet('Back to subagents');
  await tapSheet('Back to conversation actions');
  await evaluate(`__ZOTIGO_PREVIEW__.completeTurn('home')`);
  await bodyIncludes('Mark as read');
  await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/sessions/session-shared/read-state')`);
  await shot('05-menu-subagents');
  await evaluate(`window.actionMenu = document.querySelector('[aria-label="Rename conversation"]');
    requestAnimationFrame(function firstListFrame() {
      const row = ${visibleButtons}.find(e => e.closest('[role="dialog"]') && e.textContent.startsWith('Extra reviewer'));
      if (!row) return requestAnimationFrame(firstListFrame);
      window.listInPlace = row.getBoundingClientRect().right <= innerWidth;
    }); true`);
  await tapSheet('Subagents');
  await wait(`!!document.querySelector('[aria-label="Back to conversation actions"]')`, 'subagent list opens on tap');
  await wait('window.listInPlace !== undefined', 'linked failed reviewer is in the list');
  assert.ok(await evaluate('listInPlace'), 'reduced motion shows the list without a slide');
  assert.ok(await evaluate('actionMenu.isConnected'), 'opening subagents keeps the actions page in the same stack');
  await tapSheet('Back to conversation actions');
  await wait(`!document.querySelector('[aria-label="Back to conversation actions"]')`, 'back restores actions');
  await bodyIncludes('Mark as read');
  await motion('no-preference');
  await tapSheet('Subagents');
  const reviewerRow = `${visibleButtons}.find(e => e.closest('[role="dialog"]') && e.textContent.startsWith('Architecture review'))`;
  await wait(`!!(${reviewerRow})`, 'reviewer list open');
  await wait(`actionMenu.getBoundingClientRect().left < 0 && (${reviewerRow}).getBoundingClientRect().right <= innerWidth`, 'menu recedes as the list comes in');
  await evaluate(`window.reviewerRow = ${reviewerRow}; window.reviewerTop = reviewerRow.getBoundingClientRect().top;
    window.sheetBack = document.querySelector('[aria-label="Back to conversation actions"]');
    requestAnimationFrame(function firstDetailFrame() {
      const dialog = sheetBack.closest('[role="dialog"]');
      if (!dialog) return;
      if (!dialog.innerText.includes('Inspect daemon boundaries')) return requestAnimationFrame(firstDetailFrame);
      window.firstFrameHasTool = dialog.innerText.includes('pnpm test reader');
    }); true`);
  await tapSheet('Architecture review');
  await wait(`[...document.querySelectorAll('[role="dialog"]')].some(e => e.innerText.includes('Round 1') && e.innerText.includes('The pending reader is released on disconnect.'))`, 'both rounds loaded in the reviewer sheet');
  await wait('window.firstFrameHasTool !== undefined', 'first transcript frame');
  assert.ok(await evaluate('window.firstFrameHasTool'), 'tool rows enter with the round header');
  const roundTwoVisible = `(() => {
    const heading = [...document.querySelectorAll('[role="dialog"] div')].find(e => !e.children.length && !e.closest('[role="button"]') && e.innerText.startsWith('Round 2'));
    if (!heading) return false;
    const rect = heading.getBoundingClientRect();
    return rect.height > 0 && document.elementFromPoint(rect.left + 5, rect.top + rect.height / 2) === heading;
  })()`;
  assert.equal(await evaluate(roundTwoVisible), false, 'second round starts below the fold');
  assert.ok(await evaluate(`!!document.querySelector('[aria-label="Back to subagents"] svg')`), 'back is an accessible icon');
  await wait(`[...document.querySelectorAll('[role="dialog"] div')].some(e => !e.children.length && !e.closest('[role="button"]') && e.innerText.startsWith('Round 1') && e.getBoundingClientRect().left < innerWidth / 4)`, 'first round slides into place');
  await shot('05a-subagent-rounds');
  assert.ok(await evaluate(`sheetBack === document.querySelector('[aria-label="Back to subagents"]')`), 'a single back button stays in place');
  await wait('reviewerRow.isConnected && reviewerRow.getBoundingClientRect().left < 0', 'list recedes behind the transcript');
  await evaluate(`window.returnIssues = []; window.returnFrames = 0;
    requestAnimationFrame(function checkReturn() {
      const dialog = sheetBack.closest('[role="dialog"]');
      if (!dialog || !dialog.innerText.includes('pnpm test reader')) return;
      if (sheetBack.getAttribute('aria-label') === 'Back to conversation actions') returnFrames++;
      if (dialog.querySelectorAll('[aria-label^="Back to "]').length !== 1) returnIssues.push('duplicate back');
      if (reviewerRow.contains(document.elementFromPoint(50, reviewerTop + 20))) returnIssues.push('list accepts premature taps');
      requestAnimationFrame(checkReturn);
    }); true`);
  await tapSheet('Back to subagents');
  await wait(`reviewerRow.isConnected && Math.abs(reviewerRow.getBoundingClientRect().top - reviewerTop) < 1
    && reviewerRow.contains(document.elementFromPoint(50, reviewerTop + 20))`, 'back restores the same list in place');
  assert.ok(await evaluate('returnFrames > 0'), 'sampled the outgoing transcript after back');
  assert.deepEqual(await evaluate('returnIssues'), [], 'one back button and no tap-through during return');
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/sessions/session-shared/read-state')`), 0, 'no read acknowledgement between sheets');
  await click('Close sheet'); await delay(400);
  await wait(`!document.querySelector('[role="dialog"]')`, 'reviewer overview closed');
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/sessions/session-shared/read-state')`), 1, 'closing the sheet acknowledges the reply');
  assert.equal(await evaluate(`document.body.innerText.includes('Check the reader cleanup again.')`), false, 'task description stays in the transcript');
  await click('Architecture review · Round 2');
  await wait(`[...document.querySelectorAll('[role="dialog"]')].some(e => e.innerText.includes('Round 2') && e.innerText.includes('The pending reader is released on disconnect.'))`, 'tool call opens the reviewer transcript directly');
  await wait(roundTwoVisible, 'second round heading is visible after opening its tool call');
  await bodyIncludes('Web activity · Status unknown');
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Back to subagents"]')`), false, 'tool call bypasses the overview');
  await shot('05a-subagent-direct');
  await click('Close sheet'); await delay(400);
  await click('spawn_subagent · failed'); await bodyIncludes('Denied: Extra reviewer denied');
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"]')`), false, 'failed delegation expands inline');
  await click('spawn_subagent · failed');
  await motion('');
  checks.push('The menu counts threads, successful calls open their round and linked denials expand inline');
  const idleHistoryRequests = await evaluate(`__ZOTIGO_PREVIEW__.snapshot('home').historyRequests`);
  await delay(700);
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.snapshot('home').historyRequests`), idleHistoryRequests, 'Idle layout does not repeatedly paginate');
  // Pagination explicitly leaves follow mode on web and native. This does not emulate native drag callbacks.
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.includes('Load earlier messages') &&
    e.getBoundingClientRect().bottom > 0 && e.getBoundingClientRect().top < innerHeight)`), false, 'older action stays above the viewport in a long transcript');
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: -100000 }); await delay(400);
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: 600 });
  const distance = `(() => { const lists=[...document.querySelectorAll('div')].filter(e=>e.getClientRects().length && e.clientHeight>100 && e.scrollHeight>e.clientHeight+100 && ['auto','scroll'].includes(getComputedStyle(e).overflowY)); const e=lists.sort((a,b)=>b.scrollHeight-a.scrollHeight)[0]; return e ? e.scrollHeight-e.clientHeight-e.scrollTop : Infinity; })()`;
  await click('Jump to latest'); await wait(`(${distance}) < 100`, 'jump reaches latest');
  await delay(700); assert.ok(await evaluate(`(${distance}) < 100`), 'Late layout retains latest position');
  await shot('05b-jump-latest'); checks.push('Pagination exits follow mode; Jump to latest reaches and retains bottom after delayed layout');
  // Leave follow mode before expanding older content. A programmatic
  // scrollIntoView alone lets layout corrections return to the footer.
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: -500 });
  await wait(`(${distance}) > 200`, 'scroll away from latest to inspect earlier messages');
  await click('Opened page example.org/docs/reconnect');
  await bodyIncludes('https://example.org/docs/reconnect');
  await bodyIncludes('2755 ms');
  await shot('05c-codex-activity'); checks.push('Codex activity shows a web target and expands to its URL and duration');
  await click('Opened page example.org/docs/reconnect');
  await click('Ran pnpm test && git diff --stat'); await bodyIncludes('Tests: 28 passed');
  const toolTitle = `${visibleButtons}.find(e => e.textContent.trim().startsWith('$ pnpm test'))`;
  assert.ok(await evaluate(`!!${toolTitle}`), 'Expanded tool shows its command');
  await evaluate(`${toolTitle}.scrollIntoView({block:'center'})`);
  await shot('06-tool-result'); checks.push('Real conversation renders rich history and expandable tool result');
  await click('Wrap');
  await bodyIncludes('const client = new DaemonClient(connection, fetch);');
  await shot('06b-code-block');
  await click('View diagram'); await delay(2500); await shot('06c-mermaid');
  await click('Close diagram');
  checks.push('Fenced code has a native block with wrap/copy; Mermaid opens its offline diagram viewer');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Select message text')`), false, 'No per-message source-selection buttons');
  checks.push('Inline native selection replaces source-sheet buttons; iOS menu actions require native verification');
  const richFooter = `[...document.querySelectorAll('[aria-label="Copy message"]')].find(e => e.parentElement.parentElement.textContent.includes('Workspace checks'))`;
  // VirtualizedList may have unmounted the recent turn while showing the tool result.
  for (let i = 0; i < 12 && !await evaluate(`!!(${richFooter})`); i++) {
    await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: -500 });
    await delay(300);
  }
  await wait(`!!(${richFooter})`, 'user message with two tables');
  await evaluate(`(${richFooter}).scrollIntoView({block:'center'})`);
  await bodyIncludes('I’ll check the host boundary');
  assert.ok(await evaluate(`(() => {
    const footer = (${richFooter}).parentElement;
    const bubble = footer.previousElementSibling;
    const tables = [...bubble.querySelectorAll('div')].filter(e => getComputedStyle(e).overflowX === 'auto');
    const reply = [...document.querySelectorAll('span,div')].find(e => e.textContent.startsWith('I’ll check the host boundary'));
    return tables.length === 2 && tables.every(e => getComputedStyle(e).flexGrow === '0')
      && bubble.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top
      && footer.getBoundingClientRect().bottom <= reply?.getBoundingClientRect().top;
  })()`), 'Tables keep intrinsic height and the user footer fits before the reply');
  await shot('06d-user-tables'); checks.push('Multi-table user bubble, copy action and reply do not overlap');
  if (await evaluate(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Jump to latest')`)) await click('Jump to latest');
  await wait(`!!document.querySelector('img[alt="Conversation attachment"]') || [...document.querySelectorAll('[role="img"]')].some(e => e.getAttribute('aria-label') === 'Conversation attachment')`, 'fixture image rendered'); await shot('07-attachment');
  // Headless Chrome opens the picker immediately; intercept the hidden input before it is clicked.
  await call('Page.setInterceptFileChooserDialog', { enabled: true });
  async function chooseAttachment(source, ...files) {
    const chooser = new Promise((resolve) => socket.addEventListener('message', function listener({ data }) {
      const message = JSON.parse(String(data));
      if (message.method === 'Page.fileChooserOpened') { socket.removeEventListener('message', listener); resolve(message.params); }
    }));
    await click('Attach'); await click(source);
    const { backendNodeId } = await chooser;
    await call('DOM.setFileInputFiles', { backendNodeId, files });
  }
  // Encode a short test clip locally for the real picker and player.
  const clip = await evaluate(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const recorded = new Promise(resolve => { recorder.ondataavailable = e => resolve(e.data); });
    recorder.start();
    ctx.fillStyle = '#335577'; ctx.fillRect(0,0,160,90);
    ctx.fillStyle = 'white'; ctx.fillText('Video preview', 43, 45);
    await new Promise(resolve => setTimeout(resolve, 300));
    recorder.stop(); stream.getTracks().forEach(t => t.stop());
    return Array.from(new Uint8Array(await (await recorded).arrayBuffer()));
  })()`);
  const video = path.join(output, 'recording.webm');
  await fs.writeFile(video, Buffer.from(clip));
  // A real browser-encoded JPEG intentionally bears a .png filename, reproducing picker metadata mismatch.
  const jpeg = await evaluate(`(() => { const c=document.createElement('canvas');c.width=240;c.height=140;const x=c.getContext('2d');x.fillStyle='#303030';x.fillRect(0,0,240,140);x.fillStyle='#77b7ff';x.fillRect(20,20,200,60);x.fillStyle='white';x.font='16px sans-serif';x.fillText('JPEG bytes / PNG name',20,115);return c.toDataURL('image/jpeg').split(',')[1];})()`);
  const upload = path.join(output, 'jpeg-bytes-named-png.png'); await fs.writeFile(upload, Buffer.from(jpeg, 'base64'));
  await chooseAttachment('Photo library', video, upload);
  await click('recording.webm');
  await wait(`document.querySelector('[role="dialog"] video')?.videoWidth === 160`, 'draft video decoded');
  await shot('07a-video-preview');
  await click('Close sheet'); await delay(400);
  await wait(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Remove image 1')`, 'attached image');
  await input('Message', 'Verify the uploaded screenshot and host isolation.');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home','send-rejected')`); await click('Send'); await bodyIncludes('Fixture: message rejected.');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.trim() === 'Reconnect')`), false, 'Action error must not offer transport reconnect');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message"]').value`), 'Verify the uploaded screenshot and host isolation.');
  await shot('08-rejected-draft'); checks.push('HTTP 400 action error preserves editable draft and does not show Reconnect');
  await evaluate(`__ZOTIGO_PREVIEW__.fault('home','none')`); await click('Send');
  await wait(`__ZOTIGO_PREVIEW__.snapshot('home').lastSubmission?.accepted === true`);
  const submission = await evaluate(`__ZOTIGO_PREVIEW__.snapshot('home').lastSubmission`);
  assert.equal(submission.body.images[0].mime_type, 'image/jpeg'); assert.ok(submission.body.client_message_id); assert.equal(submission.body.images.length, 1);
  assert.equal(submission.body.text, 'Verify the uploaded screenshot and host isolation.\n\nAttached files (use tools to read or analyze):\n\n[recording.webm](</workspace/.attachments/recording.webm>)');
  checks.push('A single selection mixes video and photo, previews the clip, and retries a rejected draft with a video file reference and one image');
  await wait(`document.querySelector('[aria-label="Message"]').value === ''`); await delay(1200); await shot('09-send-complete'); checks.push('Actual uploaded JPEG bytes are sent as image/jpeg with a durable client message ID; accepted draft clears');
  const uploadedLink = `[...document.querySelectorAll('span')].find(e => !e.children.length && e.textContent === 'recording.webm')`;
  await wait(`!!(${uploadedLink})`, 'video link in sent message');
  await evaluate(`(${uploadedLink}).click()`);
  await wait(`document.querySelector('video')?.videoWidth === 160`, 'uploaded video reopened in Files');
  await shot('09a-reopened-video');
  await back(); await wait(`__ZOTIGO_PREVIEW__.snapshot('home').activeStreams === 1`);
  checks.push('Sent video link opens the uploaded clip in Files');
  await back(); await wait(`__ZOTIGO_PREVIEW__.snapshot('home').activeStreams === 0`); checks.push('Leaving conversation releases its event stream');
  await back(); await back(); await click('Switch device'); await click('Switch device: Work Linux');
  await bodyIncludes('Work: Multi-host mobile architecture'); await shot('10-work-host');
  await click('Work: Multi-host mobile architecture'); await wait(`__ZOTIGO_PREVIEW__.snapshot('work').activeStreams === 1`);
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.snapshot('work').lastSubmission ?? null`), null);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Message"]').value`), '');
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.snapshot('home').activeStreams`), 0);
  await shot('11-work-conversation'); checks.push('Same session ID on Work has no Home submission/draft and Home stream remains closed');
  const canSaveTitle = `${visibleButtons}.some(e => e.textContent.trim() === 'Save' && e.getAttribute('aria-disabled') !== 'true' && !e.disabled)`;
  await click('Conversation details'); await wait(`!!document.querySelector('[aria-label="Rename conversation"]') && !${canSaveTitle}`, 'unchanged title cannot be saved');
  await input('Rename conversation', 'Work: renamed in smoke'); await wait(canSaveTitle, 'Save enabled for an edit');
  await click('Save'); await wait(`!${canSaveTitle}`, 'saved title cannot be submitted again');
  await bodyIncludes('Work: renamed in smoke');
  // The Session ID copies from the same sheet (Desktop: sidebar menu).
  await evaluate(`navigator.clipboard.writeText = async (text) => { window.__copied = text; }; true`);
  await click('Copy Session ID'); await wait(`window.__copied === 'session-shared'`, 'the session ID is copied');
  await bodyIncludes('Copied session-shared');
  await click('Dismiss sheet');
  checks.push('The conversation sheet copies its Session ID');
  checks.push('Rename offers Save only while the title differs from what is saved');
  const streamedMarkdown = '![Streaming image](/sessions/session-shared/images/preview)\n\n```ts\nconst stable = true;\n```\n\nStreaming stability check: ';
  await evaluate('__ZOTIGO_PREVIEW__.appendMarkdown("work", ' + JSON.stringify(streamedMarkdown) + ')');
  await delay(900);
  await evaluate('globalThis.__streamCode = [...document.querySelectorAll(\'[aria-label="Copy code"]\')].at(-1); globalThis.__streamImage = [...document.querySelectorAll(\'img[alt="Conversation attachment"]\')].at(-1); true');
  assert.ok(await evaluate('!!__streamCode && !!__streamImage'), 'Streaming rich blocks are rendered');
  for (let i = 0; i < 8; i++) {
    await evaluate('__ZOTIGO_PREVIEW__.appendMarkdown("work", ' + JSON.stringify('chunk ' + i + '. ') + ')');
    await delay(120);
    assert.ok(await evaluate('__streamCode.isConnected && __streamImage.isConnected'), 'Appending stream text preserves mounted code/image nodes');
  }
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: -200 });
  await evaluate('__streamCode.scrollIntoView({block:"center"})');
  await shot('12-streaming-rich-content');
  checks.push('Repeated SSE text updates preserve existing code and image nodes instead of remounting them');
  await evaluate(`__ZOTIGO_PREVIEW__.completeTurn('work'); window.releaseFork = __ZOTIGO_PREVIEW__.holdFork('work'); true`);
  await click('Conversation details');
  await wait(`${visibleButtons}.some(e => e.textContent === 'Fork conversation' && e.getAttribute('aria-disabled') !== 'true')`);
  await click('Fork conversation', '[role="dialog"]');
  await wait(`${visibleButtons}.some(e => e.textContent.startsWith('Subagents') && e.getAttribute('aria-disabled') === 'true')`, 'subagent entry disabled during a fork');
  await evaluate('window.releaseFork()');
  await wait(`!document.querySelector('[role="dialog"]') && document.body.innerText.includes('Fork · Work: renamed in smoke')`, 'fork opens without a stale modal');
  // Exercise both entry points on the same completed turn in the original session.
  await back();
  await wait(`!document.body.innerText.includes('Fork · Work: renamed in smoke') && document.body.innerText.includes('Work: renamed in smoke')`, 'return to the original conversation');
  // The virtualized timeline may restore an older scroll position after the fork.
  if (!await evaluate(`document.body.innerText.includes('Architecture review · Round 2')`))
    await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: 100000 });
  await bodyIncludes('Architecture review · Round 2');
  await evaluate(`window.releaseFork = __ZOTIGO_PREVIEW__.holdFork('work'); true`);
  await click('Fork from this turn');
  await wait(`${visibleButtons}.some(e => e.getAttribute('aria-label') === 'Fork from this turn' && e.getAttribute('aria-disabled') === 'true')`, 'message fork in progress');
  assert.ok(await evaluate(`${visibleButtons}.some(e => e.textContent.startsWith('Architecture review · Round 2') && e.getAttribute('aria-disabled') === 'true')`), 'direct entry disabled during a message fork');
  await evaluate('window.releaseFork()');
  await bodyIncludes('Fork · Work: renamed in smoke');
  checks.push('Fork blocks both menu and direct subagent navigation until the new session opens');
  // Restoring archives changes the tree. Use a fresh fixture so tests of
  // navigation and conversation scrolling keep their original list sizes.
  await evaluate(`__ZOTIGO_PREVIEW__.reset(); __ZOTIGO_PREVIEW__.resetStorage(); true`);
  await call('Page.navigate', { url: address });
  await bodyIncludes('The iPad split view needs one more check'); await back();
  await bodyIncludes('Home: Multi-host mobile architecture');
  await click('Home: Multi-host mobile architecture'); await bodyIncludes('Approval required');
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 190, y: 350, deltaX: 0, deltaY: -450 });
  await delay(400);
  await click('Deny');
  await bodyIncludes('Confirm deny');
  assert.equal(await evaluate(`${visibleButtons}.some(e => e.textContent.trim() === 'Approve')`), false);
  await input('Reason for denying (optional)', 'Check the scope');
  await evaluate(`${visibleButtons}.find(e => e.textContent.trim() === 'Confirm deny').scrollIntoView({block:'center'})`);
  await shot('deny');
  await click('Cancel');
  await bodyIncludes('Approve');
  await click('Deny');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Reason for denying (optional)"]').value`), '');
  await click('Cancel');
  checks.push('Denial replaces approval with cancel and discards the unsubmitted reason on cancel');
  await click('Conversation details'); await click('Notifications');
  await click('Release check #1', '[role="dialog"]');
  await bodyIncludes('2 / 2'); await bodyIncludes('Review the release candidate and summarize outstanding issues.');
  await wait(`[...document.querySelectorAll('[role="dialog"]')].some(e => e.innerText.includes('Zotigo Mobile / iOS client · feature/mobile'))`, 'workspace in linked task detail');
  await shot('02-schedules-linked');
  await click('Edit', '[role="dialog"]'); await input('Run at', '2099-03-14 12:30');
  await click('Save and enable'); await bodyIncludes('Current 4'); await bodyIncludes('Completed 20');
  await bodyIncludes("One-time 2");
  await bodyIncludes('Release check #1'); await shot('02-schedules-reactivated');
  checks.push('Notification opens the linked task on page two and changing its timing enables it');
  await back(); await bodyIncludes('Approval required');
  await back(); await bodyIncludes('Home: Multi-host mobile architecture');
  await click('Settings'); await bodyIncludes('Model profiles');
  await click('Archive management'); await bodyIncludes('Video uploads and playback'); await shot('02b-archives');
  await click('Restore… Picocli'); await bodyIncludes('Restore project only');
  await evaluate(`document.querySelector('[role="checkbox"]').click()`);
  await bodyIncludes('Restore project and 1 workspace'); await shot('02b-archive-project');
  await click('Close sheet'); await delay(400);
  await input('Search projects, workspaces or sessions', 'CLI help');
  await bodyIncludes('Improve CLI help'); await click('Restore workspace… Improve CLI help');
  await bodyIncludes('This session was archived with its workspace'); await shot('02b-archive-confirm');
  await evaluate(`${visibleButtons}.find(e => e.textContent.trim() === 'Restore workspace').click()`);
  await bodyIncludes('Restored to Picocli / Command line');
  await click('Show all'); await click('Restore Video uploads and playback');
  await bodyIncludes('Restored to Zotigo Mobile / Stream recovery review'); await back();
  checks.push('Archives find inherited sessions and restore both ancestors or a single session');
  // iPad: the sidebar stays on screen, so opening and leaving detail screens
  // must not reload it (the list would flash and lose its place).
  await call('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 2, mobile: true });
  await evaluate(`__ZOTIGO_PREVIEW__.reset(); __ZOTIGO_PREVIEW__.resetStorage(); true`);
  await call('Page.navigate', { url: address });
  await wait(`typeof __ZOTIGO_PREVIEW__ !== 'undefined'`);
  await bodyIncludes('Home: Multi-host mobile architecture'); await delay(1000);
  await bodyIncludes('The iPad split view needs one more check'); await shot('main-start-ipad');
  await click('Add to chat · Review daemon API contracts');
  await bodyIncludes('The iPad split view needs one more check');
  await shot('ipad-reference');
  await click('Remove reference Review daemon API contracts');
  checks.push('iPad sidebar adds to the current draft without changing the selected session');
  checks.push('iPad opens the same conversation with the project list still visible');
  await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/catalog/navigation')`);
  await click('Implement persistent drafts'); await delay(800); await back(); await delay(500);
  await click('Settings'); await bodyIncludes('Model profiles'); await back(); await delay(500);
  assert.equal(await evaluate(`__ZOTIGO_PREVIEW__.takeRequests('/catalog/navigation')`), 0, 'navigating on iPad does not reload the sidebar');
  await shot('13-ipad-sidebar');
  await click('Task board'); await click('Check release evidence');
  await bodyIncludes('The iPad test log is missing'); await shot('main-ipad');
  await click('Main Agent usage'); await bodyIncludes('2,880'); await back();
  checks.push('iPad sidebar opens the task board and usage in the detail pane');
  await click('Settings'); await click('Files'); await click('README.md'); await bodyIncludes('Zotigo mobile');
  await shot('13-ipad-file'); await click('Edit'); await wait(`${editor}?.value.startsWith('# Zotigo mobile')`, 'iPad source');
  await shot('13-ipad-edit'); await click('Cancel'); await back(); await back();
  await click('Activity view'); await bodyIncludes('Search all sessions');
  await click('Implement persistent drafts'); await wait(`!!document.querySelector('[aria-label="Message"]')`, 'activity opens iPad detail');
  await bodyIncludes("Search all sessions"); await shot('13a-ipad-activity');
  await click('Back to projects'); await bodyIncludes('Projects');
  assert.ok(await evaluate(`!!document.querySelector('[aria-label="Message"]')`), 'switching the sidebar preserves the open conversation');
  await back();
  checks.push('iPad keeps Activity in the sidebar while opening a conversation');
  checks.push('iPad sidebar is not reloaded by opening and leaving detail screens');
  // A change made in a detail screen shows in the sidebar at once.
  await click('Implement persistent drafts'); await wait(`!!document.querySelector('[aria-label="Message"]')`, 'conversation opens');
  await click('Conversation details'); await input('Rename conversation', 'Drafts renamed on iPad');
  await click('Save'); await delay(300); await click('Dismiss sheet');
  await wait(`[...document.querySelectorAll('[role="button"]')].some(e => e.getBoundingClientRect().left < 400 && e.innerText.startsWith('Drafts renamed on iPad'))`, 'the sidebar shows the new title');
  checks.push('A rename in a detail screen updates the iPad sidebar without waiting for its poll');
  // First run on iPad: a new device appears and connects without a restart.
  await call('Page.navigate', { url: address + (address.includes('?') ? '&' : '?') + 'empty' });
  await wait(`typeof __ZOTIGO_PREVIEW__ !== 'undefined'`);
  await click('Add device');
  await input('Name', 'Home Mac Studio'); await input('Daemon address', 'https://home.fixture.test'); await input('Daemon token', 'fixture-token');
  await click('Save device');
  await bodyIncludes('Home: Multi-host mobile architecture');
  assert.equal(await evaluate(`document.body.innerText.includes('Connect a device')`), false, 'the sidebar no longer offers to add a first device');
  await shot('14-ipad-first-device');
  checks.push('First run on iPad: adding a device connects to it and the sidebar shows it');
  assert.deepEqual(runtimeErrors, [], 'No uncaught browser runtime exceptions');
  await fs.writeFile(path.join(output, 'smoke.json'), JSON.stringify({ passed: true, viewport: '393x852 @2', preview: address, checks, screenshots, runtimeErrors, limits: 'React Native Web fixture validation; not native iOS validation.' }, null, 2));
  console.log(JSON.stringify({ passed: true, checks: checks.length, output }));
} catch (error) {
  try { await shot('failure'); } catch {}
  const text = await evaluate('document.body.innerText').catch(() => 'Page unavailable');
  const controls = await evaluate(`[...document.querySelectorAll('[aria-label]')].map(e=>({tag:e.tagName,role:e.getAttribute('role'),label:e.getAttribute('aria-label')}))`).catch(()=>[]);
  await fs.writeFile(path.join(output, 'smoke.json'), JSON.stringify({ passed: false, error: String(error), checks, screenshots, runtimeErrors, body: text, controls }, null, 2));
  throw error;
} finally {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  socket.close(); await fetch(`http://localhost:9222/json/close/${target.id}`).catch(() => {});
}
