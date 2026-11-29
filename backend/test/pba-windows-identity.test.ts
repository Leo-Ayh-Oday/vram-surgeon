import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureProcessIdentity,
  queryWindowsProcessCreation,
  recoverVerifiedProcessTree,
  recoverVerifiedWindowsProcess,
  type AttemptProcessOwnership,
  type WindowsProcessState,
} from '../src/orchestration/processOwnership.js';

const children: ChildProcess[] = [];

function ownership(token = 'windows-creation:133000000000000000'): AttemptProcessOwnership {
  return {
    instanceId: '11111111-1111-4111-8111-111111111111',
    attemptId: '22222222-2222-4222-8222-222222222222',
    startToken: '33333333-3333-4333-8333-333333333333',
    platform: 'win32',
    process: { pid: 4321, processGroupId: null, processStartToken: token },
  };
}

afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null) child.kill('SIGKILL');
});

describe('PBA-A01 Windows non-reusable process ownership', () => {
  it('refuses to kill when the same PID now has a different creation time', async () => {
    const terminate = vi.fn(async () => undefined);
    const query = vi.fn(async (): Promise<WindowsProcessState> => ({ exists: true, creationTime: '999000000000000000' }));
    await expect(recoverVerifiedWindowsProcess(ownership(), 1000, query, terminate)).rejects.toMatchObject({ code: 'PROCESS_OWNERSHIP_UNVERIFIED' });
    expect(terminate).not.toHaveBeenCalled();
  });

  it('rejects legacy PID-only tokens before any process query or termination', async () => {
    const query = vi.fn(async (): Promise<WindowsProcessState> => ({ exists: true, creationTime: '133000000000000000' }));
    const terminate = vi.fn(async () => undefined);
    await expect(recoverVerifiedWindowsProcess(ownership('windows-pid:4321'), 1000, query, terminate)).rejects.toMatchObject({ code: 'PROCESS_OWNERSHIP_UNVERIFIED' });
    expect(query).not.toHaveBeenCalled();
    expect(terminate).not.toHaveBeenCalled();
  });

  it('fails closed when creation time cannot be queried', async () => {
    const terminate = vi.fn(async () => undefined);
    const query = vi.fn(async (): Promise<WindowsProcessState> => { throw new Error('ACCESS_DENIED'); });
    await expect(recoverVerifiedWindowsProcess(ownership(), 1000, query, terminate)).rejects.toMatchObject({ code: 'PROCESS_OWNERSHIP_UNVERIFIED' });
    expect(terminate).not.toHaveBeenCalled();
  });

  it('terminates only after creation-time ownership is verified and confirms exit', async () => {
    const terminate = vi.fn(async () => undefined);
    const states: WindowsProcessState[] = [
      { exists: true, creationTime: '133000000000000000' },
      { exists: false },
    ];
    const query = vi.fn(async (): Promise<WindowsProcessState> => states.shift() ?? { exists: false });
    await expect(recoverVerifiedWindowsProcess(ownership(), 1000, query, terminate)).resolves.toBeUndefined();
    expect(terminate).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledWith(4321);
  });

  it.skipIf(process.platform !== 'win32')('verifies and terminates a real Windows process by creation time', async () => {
    const executable = process.env.VRAM_SURGEON_TRAIN_PYTHON ?? 'python';
    const child = spawn(executable, ['-c', 'import time; time.sleep(30)'], { shell: false, stdio: 'ignore', windowsHide: true });
    children.push(child);
    if (child.pid === undefined) throw new Error('Missing Windows PID');
    const identity = await captureProcessIdentity(child.pid, 'win32', executable);
    expect(identity.processStartToken).toMatch(/^windows-creation:[0-9]{1,20}$/);
    const current = await queryWindowsProcessCreation(executable, child.pid);
    expect(current.creationTime).toBe(identity.processStartToken.slice('windows-creation:'.length));
    const processOwnership = ownership(identity.processStartToken);
    processOwnership.process.pid = child.pid;
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    await recoverVerifiedProcessTree(processOwnership, 5000, executable);
    await exited;
  }, 10_000);
});
