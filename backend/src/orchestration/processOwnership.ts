import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { z } from 'zod';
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

export interface WindowsProcessState {
  exists: boolean;
  creationTime?: string;
}

export type WindowsIdentityQuery = (pid: number) => Promise<WindowsProcessState>;
export type WindowsTreeTerminator = (pid: number) => Promise<void>;

const windowsIdentityResultSchema = z.union([
  z.object({ exists: z.literal(false) }).strict(),
  z.object({ exists: z.literal(true), creationTime: z.string().regex(/^[0-9]{1,20}$/) }).strict(),
]);

const WINDOWS_IDENTITY_SCRIPT = String.raw`
import ctypes
import json
import sys
from ctypes import wintypes
pid = int(sys.argv[1])
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.GetProcessTimes.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.FILETIME), ctypes.POINTER(wintypes.FILETIME), ctypes.POINTER(wintypes.FILETIME), ctypes.POINTER(wintypes.FILETIME)]
kernel32.GetProcessTimes.restype = wintypes.BOOL
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL
handle = kernel32.OpenProcess(0x1000, False, pid)
if not handle:
    if ctypes.get_last_error() == 87:
        print(json.dumps({"exists": False}))
        sys.exit(0)
    sys.exit(2)
try:
    creation = wintypes.FILETIME()
    exit_time = wintypes.FILETIME()
    kernel_time = wintypes.FILETIME()
    user_time = wintypes.FILETIME()
    if not kernel32.GetProcessTimes(handle, ctypes.byref(creation), ctypes.byref(exit_time), ctypes.byref(kernel_time), ctypes.byref(user_time)):
        sys.exit(2)
    value = (creation.dwHighDateTime << 32) | creation.dwLowDateTime
    print(json.dumps({"exists": True, "creationTime": str(value)}))
finally:
    kernel32.CloseHandle(handle)
`;

function managementEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', WINDIR: process.env.WINDIR ?? '',
    TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '', PYTHONIOENCODING: 'utf-8',
  };
}

export async function queryWindowsProcessCreation(executable: string, pid: number): Promise<WindowsProcessState> {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('PROCESS_IDENTITY_UNAVAILABLE');
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-c', WINDOWS_IDENTITY_SCRIPT, String(pid)], {
      env: managementEnvironment(), shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('PROCESS_IDENTITY_UNAVAILABLE'));
    }, 5000);
    timer.unref();
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (Buffer.byteLength(stdout, 'utf8') > 4096) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          child.kill('SIGKILL');
          reject(new Error('PROCESS_IDENTITY_UNAVAILABLE'));
        }
      }
    });
    child.stderr?.resume();
    child.once('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('PROCESS_IDENTITY_UNAVAILABLE'));
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) { reject(new Error('PROCESS_IDENTITY_UNAVAILABLE')); return; }
      try { resolve(windowsIdentityResultSchema.parse(JSON.parse(stdout) as unknown)); }
      catch { reject(new Error('PROCESS_IDENTITY_UNAVAILABLE')); }
    });
  });
}

export async function terminateWindowsTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('PROCESS_OWNERSHIP_UNVERIFIED');
  await new Promise<void>((resolve, reject) => {
    const child = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      env: managementEnvironment(), shell: false, stdio: 'ignore', windowsHide: true,
    });
    child.once('error', () => reject(new Error('PROCESS_OWNERSHIP_UNVERIFIED')));
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error('PROCESS_OWNERSHIP_UNVERIFIED')));
  });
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
    return { state: fields[0] ?? '', processGroupId: Number(fields[2]), startToken: `${currentBoot}:${startTime}` };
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

export async function captureProcessIdentity(pid: number, platform: NodeJS.Platform, executable: string): Promise<ProcessIdentity> {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('PROCESS_IDENTITY_UNAVAILABLE');
  if (platform === 'win32') {
    const current = await queryWindowsProcessCreation(executable, pid);
    if (!current.exists || current.creationTime === undefined) throw new Error('PROCESS_IDENTITY_UNAVAILABLE');
    return { pid, processGroupId: null, processStartToken: `windows-creation:${current.creationTime}` };
  }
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

export async function recoverVerifiedWindowsProcess(
  ownership: AttemptProcessOwnership,
  timeoutMs: number,
  query: WindowsIdentityQuery,
  terminate: WindowsTreeTerminator,
): Promise<void> {
  if (ownership.platform !== 'win32' || ownership.process.processGroupId !== null) throw unverified();
  const match = /^windows-creation:([0-9]{1,20})$/.exec(ownership.process.processStartToken);
  if (match === null) throw unverified();
  const expectedCreation = match[1];
  let current: WindowsProcessState;
  try { current = await query(ownership.process.pid); }
  catch { throw unverified(); }
  if (!current.exists) return;
  if (current.creationTime !== expectedCreation) throw unverified();
  try { await terminate(ownership.process.pid); }
  catch { throw unverified(); }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let after: WindowsProcessState;
    try { after = await query(ownership.process.pid); }
    catch { throw unverified(); }
    if (!after.exists || after.creationTime !== expectedCreation) return;
    await delay(50);
  }
  throw timeout();
}

export async function recoverVerifiedProcessTree(ownership: AttemptProcessOwnership, timeoutMs: number, executable: string): Promise<void> {
  if (ownership.platform !== process.platform) throw unverified();
  if (ownership.process.processGroupId === null && process.platform !== 'win32') throw unverified();
  if (process.platform === 'win32') {
    await recoverVerifiedWindowsProcess(
      ownership,
      timeoutMs,
      (pid) => queryWindowsProcessCreation(executable, pid),
      terminateWindowsTree,
    );
    return;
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
