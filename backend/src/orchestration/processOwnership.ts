import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createProcessTerminator } from '../adapters/probe.js';
import { ApiError } from '../http/errors.js';

export interface ProcessIdentity {
  pid: number;
  processGroupId: number | null;
  processStartToken: string;
}

export interface AttemptProcessOwnership {
  instanceId: string;
  attemptId: string;
  startToken: string;
  platform: NodeJS.Platform;
  process: ProcessIdentity;
}

interface LinuxStat {
  state: string;
  processGroupId: number;
  startToken: string;
}

function bootId(): string | undefined {
  try { return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); }
  catch { return undefined; }
}

function linuxStat(pid: number): LinuxStat | undefined {
  try {
    const content = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const boundary = content.lastIndexOf(')');
    if (boundary < 0) return undefined;
    const fields = content.slice(boundary + 2).split(' ');
    const startTime = fields[19];
    const currentBoot = bootId();
    if (startTime === undefined || currentBoot === undefined) return undefined;
    return {
      state: fields[0] ?? '',
      processGroupId: Number(fields[2]),
      startToken: `${currentBoot}:${startTime}`,
    };
  } catch { return undefined; }
}

function hasIdentity(pid: number, ownership: AttemptProcessOwnership): boolean {
  try {
    const environ = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
    return environ.includes(`VRAM_SURGEON_INSTANCE_ID=${ownership.instanceId}`)
      && environ.includes(`VRAM_SURGEON_ATTEMPT_ID=${ownership.attemptId}`)
      && environ.includes(`VRAM_SURGEON_START_TOKEN=${ownership.startToken}`);
  } catch { return false; }
}

export function captureProcessIdentity(pid: number, platform: NodeJS.Platform): ProcessIdentity {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('PROCESS_IDENTITY_UNAVAILABLE');
  if (platform === 'win32') return { pid, processGroupId: null, processStartToken: `windows-pid:${pid}` };
  const stats = linuxStat(pid);
  if (stats === undefined || stats.processGroupId !== pid) throw new Error('PROCESS_IDENTITY_UNAVAILABLE');
  return { pid, processGroupId: stats.processGroupId, processStartToken: stats.startToken };
}

function linuxGroupStates(processGroupId: number): Array<{ pid: number; state: string }> {
  const members: Array<{ pid: number; state: string }> = [];
  let entries: string[];
  try { entries = readdirSync('/proc'); } catch { return []; }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const stats = linuxStat(Number(entry));
    if (stats !== undefined && stats.processGroupId === processGroupId) members.push({ pid: Number(entry), state: stats.state });
  }
  return members;
}

function matchingLinuxMembers(ownership: AttemptProcessOwnership): number[] {
  const expectedGroup = ownership.process.processGroupId;
  if (expectedGroup === null) return [];
  const members: number[] = [];
  let entries: string[];
  try { entries = readdirSync('/proc'); } catch { return []; }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    const stats = linuxStat(pid);
    if (stats === undefined || stats.state === 'Z' || stats.processGroupId !== expectedGroup) continue;
    if (hasIdentity(pid, ownership)) members.push(pid);
  }
  return members;
}

function unverified(): ApiError {
  return new ApiError(500, 'PROCESS_OWNERSHIP_UNVERIFIED', 'An interrupted process cannot be safely verified; service fails closed.');
}

function timeout(): ApiError {
  return new ApiError(500, 'PROCESS_RECOVERY_TIMEOUT', 'The interrupted process tree did not exit; service fails closed.');
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function recoverVerifiedProcessTree(ownership: AttemptProcessOwnership, timeoutMs: number): Promise<void> {
  if (ownership.platform !== process.platform) throw unverified();
  if (ownership.process.processGroupId === null && process.platform !== 'win32') throw unverified();
  if (process.platform === 'win32') {
    let alive = false;
    try { process.kill(ownership.process.pid, 0); alive = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw unverified(); }
    if (!alive) return;
    if (ownership.process.processStartToken !== `windows-pid:${ownership.process.pid}`) throw unverified();
    createProcessTerminator('win32', spawn)(ownership.process.pid);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try { process.kill(ownership.process.pid, 0); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return; }
      await delay(50);
    }
    throw timeout();
  }

  const leader = linuxStat(ownership.process.pid);
  if (leader !== undefined && leader.state !== 'Z') {
    if (leader.processGroupId !== ownership.process.processGroupId || leader.startToken !== ownership.process.processStartToken || !hasIdentity(ownership.process.pid, ownership)) throw unverified();
  }
  const members = matchingLinuxMembers(ownership);
  if (members.length === 0) {
    if (leader !== undefined && leader.state !== 'Z') throw unverified();
    const group = linuxGroupStates(ownership.process.processGroupId ?? 0);
    if (group.some((member) => member.state !== 'Z')) throw unverified();
    return;
  }
  try { process.kill(-(ownership.process.processGroupId ?? 0), 'SIGKILL'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw unverified(); }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (matchingLinuxMembers(ownership).length === 0) return;
    await delay(50);
  }
  throw timeout();
}
