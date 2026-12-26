// Initialize only new data directories. Existing installations are never reset.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function initialize(directory, names) {
  if (process.platform !== 'darwin' || process.getuid() === 0) throw Error('Run as an ordinary macOS user.');
  if (existsSync(directory)) throw Error('Data folder exists. Initialization cancelled.');
  const root = resolve(import.meta.dirname,'../dist');
  if ((resolve(directory)+'/').startsWith(root+'/')) throw Error('Data cannot reside under dist.');
  const bindings = names.map(mac => {
    if (!/^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(mac)) throw Error('Expected a Mac short user name');
    const uid = Number(execFileSync('/usr/bin/id', ['-u',mac], {encoding:'utf8'}).trim());
    if (!Number.isInteger(uid) || uid < 500) throw Error('Expected an ordinary local account');
    return {mac, uid, id:randomUUID(), name:mac, email:mac.toLowerCase()+'@firstbooking.test'};
  });
  if (!bindings.length || new Set(bindings.map(b => b.uid)).size !== names.length) throw Error('Invalid or duplicate user');
  mkdirSync(resolve(directory,'..'), {recursive:true,mode:0o700});
  mkdirSync(directory, {mode:0o700});
  writeFileSync(resolve(directory,'bindings.json'), JSON.stringify(bindings,null,2), {flag:'wx',mode:0o600});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = resolve(process.env.FIRSTBOOKING_DATA || resolve(homedir(),'.local/share/firstbooking/accounts'));
  initialize(directory, process.argv.length > 2 ? process.argv.slice(2) : [userInfo().username]);
  console.log('Initialized private accounts in',directory);
}
