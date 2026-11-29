const OWNER_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const MAX_OWNER_LENGTH = 64;
const MAX_REPOSITORY_LENGTH = 96;

export function validatePublicHfRepoId(value: string): string {
  const parts = value.split('/');
  if (parts.length !== 2) {
    throw new Error('模型仓库 ID 必须是公开的 owner/repository，不能包含路径、URL 或额外斜杠。');
  }
  const [owner, repository] = parts;
  if (
    owner.length > MAX_OWNER_LENGTH ||
    repository.length > MAX_REPOSITORY_LENGTH ||
    !OWNER_PATTERN.test(owner) ||
    !REPOSITORY_PATTERN.test(repository)
  ) {
    throw new Error('模型仓库 ID 只能包含合法名称字符，且 owner 不超过 64、repository 不超过 96 个字符。');
  }
  return value;
}
