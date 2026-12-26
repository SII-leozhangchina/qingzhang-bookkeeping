import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const options = { encoding: 'utf8', timeout: 3500, maxBuffer: 8 * 1024 * 1024, env: { LC_ALL: 'C' } };

// Only use the client end of this live loopback connection. A missing or
// ambiguous match must never fall back to the console user or a client header.
export function clientPID(output, clientPort, serverPort) {
  const local = '127.0.0.1.' + clientPort;
  const remote = '127.0.0.1.' + serverPort;
  const rows = output.split('\n').map(line => line.trim().split(/\s+/)).filter(row =>
    row[0] === 'tcp4' && row[3] === local && row[4] === remote && row[5] === 'ESTABLISHED');
  if (rows.length !== 1 || rows[0].length < 19) throw Error('Connection not found');
  const pid = rows[0].at(-9).match(/:(\d+)$/)?.[1];
  if (!pid || Number(pid) <= 1) throw Error('Missing client PID');
  return pid;
}

const connections = new WeakMap();
async function identify(socket) {
  const { remoteAddress, localAddress, remotePort, localPort } = socket;
  if (remoteAddress !== '127.0.0.1' || localAddress !== '127.0.0.1' || !remotePort) throw Error('Loopback required');
  const lookup = async () => clientPID((await run('/usr/sbin/netstat', ['-anv', '-p', 'tcp'], options)).stdout, remotePort, localPort);
  const pid = await lookup();
  const uid = (await run('/bin/ps', ['-p', pid, '-o', 'uid='], options)).stdout.trim();
  if (!/^\d+$/.test(uid) || await lookup() !== pid || socket.destroyed || socket.remotePort !== remotePort) throw Error('Client changed');
  return Number(uid);
}

export function peerUID(socket) {
  if (!connections.has(socket)) connections.set(socket, identify(socket));
  return connections.get(socket);
}
