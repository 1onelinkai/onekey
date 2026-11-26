import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = path.resolve(import.meta.dirname, '..');
const directory = await mkdtemp(path.join(tmpdir(), 'onelink-provider-restart-'));
const home = path.join(directory, 'home'), bin = path.join(home, 'bin');
await mkdir(bin, { recursive: true });
for (const name of ['codex', 'opencode', 'hermes']) await writeFile(path.join(bin, name), '#!/bin/sh\nprintf "1.0.0\\n"\n', { mode: 0o700 });
const metadata = { id: 'vision-test', name: 'Vision Test', context_window: 262144, max_output_tokens: 32768, reasoning: true, tool_call: false, cost: { input: 1, output: 3, cache_read: 0.1 }, supports_parallel_tool_calls: false, supported_reasoning_levels: ['none', 'high'], input_modalities: ['text', 'image', 'pdf', 'audio', 'video'], output_modalities: ['text', 'audio'] };
const modelServer = http.createServer((request, response) => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ data: [metadata] })); });
await new Promise(resolve => modelServer.listen(0, '127.0.0.1', resolve));
const baseURL = `http://127.0.0.1:${modelServer.address().port}`;
let child, socket, sequence = 0;
const pending = new Map();

async function launch() {
  let output = '';
  child = spawn(electron, [root, `--user-data-dir=${directory}`, '--remote-debugging-port=0'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home, CODEX_HOME: path.join(home, '.codex'), HERMES_HOME: path.join(home, '.hermes'), XDG_CONFIG_HOME: path.join(home, '.config'), PATH: bin + path.delimiter + process.env.PATH, ONELINK_DEV_URL: '' },
  });
  child.stdout.on('data', bytes => { output += bytes; });
  child.stderr.on('data', bytes => { output += bytes; });
  child.on('error', error => { output += error.message; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Application exited: ${output}`);
    const match = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
    if (match) {
      const pages = await (await fetch(`http://127.0.0.1:${match[1]}/json`)).json();
      const page = pages.find(page => page.type === 'page' && page.url.startsWith('file:'));
      if (page) {
        socket = new WebSocket(page.webSocketDebuggerUrl);
        await once(socket, 'open');
        socket.addEventListener('message', event => {
          const message = JSON.parse(event.data);
          const request = pending.get(message.id);
          if (!request) return;
          pending.delete(message.id);
          if (message.error) request.reject(new Error(message.error.message));
          else request.resolve(message.result);
        });
        await evaluate(`new Promise(resolve => {
          const timer = setInterval(() => {
            if (window.onelinkDesktop && document.querySelector('.sidebar')) { clearInterval(timer); resolve(true); }
          }, 50);
        })`);
        return;
      }
    }
    await delay(100);
  }
  throw new Error(`Application startup timed out: ${output}`);
}

async function evaluate(expression) {
  const id = ++sequence;
  const response = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, timeout: 15000 } }));
  const result = await response;
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}

async function stop() {
  socket?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  }
}


try {
  await launch();
  const providerId = await evaluate(`(async () => {
    const api = window.onelinkDesktop;
    const call = async (name, input) => { const r = await api[name](input); if (!r.ok) throw new Error(r.error); return r.data; };
    const provider = await call('createLocalProvider', { name: 'Image regression', baseURL: ${JSON.stringify(baseURL)}, apiKey: 'local-image-test-secret', protocol: 'responses', protocols: ['responses', 'openai'] });
    return provider.id;
  })()`);
  // Exercise the actual /models → React selection → encrypted store chain.
  await evaluate(`(async () => {
    [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '模型服务商').click();
    await new Promise(r => setTimeout(r, 150));
    [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '刷新').click();
    for (let i=0; i<100; i++) { if(document.querySelector('.provider-row')) break; await new Promise(r=>setTimeout(r,50)); }
    [...document.querySelector('.provider-row').querySelectorAll('button')].find(b=>b.textContent.trim()==='一键拉取模型').click();
    for (let i=0; i<100; i++) { if(document.querySelector('.model-import-row')) break; await new Promise(r=>setTimeout(r,50)); }
    const row = document.querySelector('.model-import-row'); if(!row) throw new Error('Remote model missing'); row.querySelector('input').click();
    await new Promise(r=>setTimeout(r,100));
    [...document.querySelectorAll('.model-import-modal button')].find(b=>b.textContent.trim()==='确认选择').click();
    for(let i=0; i<100; i++){if(!document.querySelector('.model-import-modal'))break;await new Promise(r=>setTimeout(r,50));}
    const result=await window.onelinkDesktop.localModels(); if(!result.ok)throw new Error(result.error);
    const saved=result.data.find(m=>m.id==='vision-test');
    if(!saved || saved.contextWindow!==262144 || saved.maxTokens!==32768 || saved.supportsTools!==false || saved.supportsReasoning!==true || saved.supportsParallelToolCalls!==false || saved.inputModalities.join()!=='text,image,pdf,audio,video' || saved.outputModalities.join()!=='text,audio' || saved.reasoningLevels.join()!=='none,high' || saved.cost?.input!==1 || saved.cost?.cacheRead!==0.1) throw new Error('React import lost model metadata: '+JSON.stringify(saved));
    const edited=await window.onelinkDesktop.updateLocalModel({providerId:${JSON.stringify(providerId)},id:'vision-test',protocols:['responses','openai']});if(!edited.ok)throw new Error(edited.error);
  })()`);
  await stop();
  await launch();
  await evaluate(`(async () => {
    const result = await window.onelinkDesktop.localModels(); if(!result.ok)throw new Error(result.error);
    const saved = result.data.find(m => m.id === 'vision-test');
    if(saved?.inputModalities?.join()!=='text,image,pdf,audio,video' || saved?.outputModalities?.join()!=='text,audio' || saved?.reasoningLevels?.join()!=='none,high' || saved?.cost?.cacheRead!==0.1 || saved.supportsTools!==false || saved.supportsParallelToolCalls!==false)throw new Error('Metadata did not survive full process restart');
  })()`);
  for (const client of ['codex', 'opencode', 'hermes']) {
    const result = await evaluate(`(async () => {
      const api = window.onelinkDesktop;
      const plan = await api.preview({ providerId: ${JSON.stringify(providerId)}, client: ${JSON.stringify(client)}, model: 'vision-test', protocol: ${JSON.stringify(client === 'codex' ? 'responses' : 'openai')}, modelSettings: { contextWindow: 128000 } });
      if (!plan.ok) throw new Error(plan.error);
      if (JSON.stringify(plan.data).includes('local-image-test-secret')) throw new Error('Secret exposed');
      const applied = await api.apply(plan.data.token); if (!applied.ok) throw new Error(applied.error);
      return { files: plan.data.files, id: applied.data.id };
    })()`);
    if (client === 'codex') assert.deepEqual(JSON.parse(await readFile(result.files.find(f => f.path.endsWith('-model-catalog.json')).path, 'utf8')).models[0].input_modalities, ['text', 'image']);
    if (client === 'opencode') assert.deepEqual(Object.values(JSON.parse(await readFile(result.files[0].path, 'utf8')).provider)[0].models['vision-test'].modalities.input, ['text', 'image', 'pdf', 'audio', 'video']);
    if (client === 'hermes') assert.equal(require('yaml').parse(await readFile(result.files[0].path, 'utf8')).custom_providers[0].models['vision-test'].supports_vision, true);
    await evaluate(`(async()=>{const r=await window.onelinkDesktop.restore(${JSON.stringify(result.id)});if(!r.ok)throw new Error(r.error);})()`);
  }
  // Check the React configuration controls expose the formerly missing capability.
  await evaluate(`(async()=>{
    [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='模型服务商').click();
    await new Promise(r=>setTimeout(r,150));
    [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新').click();
    for(let i=0;i<100;i++){if(document.querySelector('.provider-row'))break;await new Promise(r=>setTimeout(r,50));}
    [...document.querySelector('.provider-row').querySelectorAll('button')].find(b=>b.textContent.trim()==='一键配置').click();
    for(let i=0;i<100;i++){if([...document.querySelectorAll('.client-picker button')].some(b=>b.textContent.includes('Codex')))break;await new Promise(r=>setTimeout(r,50));}
  })()`);
  for (const label of ['Codex', 'OpenCode', 'Hermes']) {
    await evaluate(`(async()=>{
      const b=[...document.querySelectorAll('.client-picker button')].find(b=>b.textContent.includes(${JSON.stringify(label)}));
      if(!b)throw new Error('Missing client '+${JSON.stringify(label)}+': '+document.body.innerText.slice(-1500));b.click();
      await new Promise(r=>setTimeout(r,150));
      const model=[...document.querySelectorAll('.model-picker button')].find(b=>b.textContent.includes('Vision Test'));
      if(!model)throw new Error('Missing selectable model');model.click();
      await new Promise(r=>setTimeout(r,150));
      const field=document.querySelector('.config-advanced-controls select[aria-label="图片输入"]');
      if(!field||field.value!=='true')throw new Error('Image selection missing or lost for '+${JSON.stringify(label)});
      if(${JSON.stringify(label)}==='OpenCode') {
        const input=document.querySelector('.config-advanced-controls input[aria-label="输入类型"]');
        if(!input||input.value!=='text, image, pdf, audio, video')throw new Error('UI lost input modalities');
      }
    })()`);
  }
  console.log('PASS: production /models and React import preserve full metadata across process restart; IPC retains saved metadata with partial overrides; Codex/OpenCode/Hermes write, read back, restore; React exposes image input for all three.');
} finally { await stop(); await new Promise(resolve => modelServer.close(resolve)); await rm(directory, { recursive: true, force: true }); }
