import { describe, expect, it } from 'vitest';
import { validatePublicHfRepoId } from '../../src/lib/huggingFaceRepo';

describe('public HuggingFace repository ID validation', () => {
  it('accepts public owner/repository names without rewriting them', () => {
    for (const value of [
      'Qwen/Qwen2.5-7B-Instruct',
      'meta-llama/Llama-3.1-8B-Instruct',
      'owner_1/model.name-2_test',
    ]) {
      expect(validatePublicHfRepoId(value)).toBe(value);
    }
  });

  it('rejects URLs, local paths, queries, whitespace and extra slashes', () => {
    for (const value of [
      '',
      'owner',
      '/repository',
      'owner/',
      'owner/repository/extra',
      'owner//repository',
      'https://huggingface.co/owner/repository',
      'http://example.com/owner/repository',
      'owner/repository?download=true',
      'owner/repository#fragment',
      './owner/repository',
      '../repository',
      '/home/user/model/config.json',
      'C:\\models\\config.json',
      'owner name/repository',
      'owner/repo name',
      ' owner/repository',
      'owner/repository ',
      'owner/repository\n',
      'owner/repo%2Fsecret',
      'owner/repo@private',
    ]) {
      expect(() => validatePublicHfRepoId(value), value).toThrow();
    }
  });

  it('enforces owner and repository length limits', () => {
    expect(validatePublicHfRepoId(`${'a'.repeat(64)}/${'b'.repeat(96)}`)).toBe(
      `${'a'.repeat(64)}/${'b'.repeat(96)}`,
    );
    expect(() => validatePublicHfRepoId(`${'a'.repeat(65)}/repository`)).toThrow(/64/);
    expect(() => validatePublicHfRepoId(`owner/${'b'.repeat(97)}`)).toThrow(/96/);
  });
});
