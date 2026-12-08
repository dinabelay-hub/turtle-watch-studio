// Local development launcher: keep the host and the independent device in separate processes.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
const root = fileURLToPath(new URL('../', import.meta.url));
const major = Number(process.versions.node.split('.')[0]);
const minor = Number(process.versions.node.split('.')[1]);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('Node.js 22.13+ or Node.js 24 LTS is required.');
  process.exit(1);
}
const port = Number(process.env.PORT || 3000);
const children = [];
let closing = false;
function shutdown(code=0) {
  if (closing) return;
  closing = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  process.exitCode = code;
}
function start(label, entry, env, args = []) {
  const child = spawn(process.execPath, [...args, entry], {cwd:root, env, stdio:'inherit'});
  children.push(child);
  child.on('error', error => { console.error(label, error.message); shutdown(1); });
  child.on('exit', (code, signal) => {
    if (!closing) {
      console.error(label + ' stopped (' + (signal || code) + ').');
      shutdown(code || 1);
    }
  });
}
process.on('SIGINT', ()=>shutdown(0));
process.on('SIGTERM', ()=>shutdown(0));
const env = {...process.env, PORT:String(port), NODE_ENV:process.env.NODE_ENV || 'development'};
console.log('Starting Turtle-Watch Studio and independent virtual hardware...');
console.log('App: http://localhost:'+port);
console.log('Direct measurement emulator: http://localhost:'+port+'/hardware-emulator');
start('Virtual device', 'emulator/device.mjs', env);
start('Turtle-Watch host', 'server.ts', env, ['--import', 'tsx']);
