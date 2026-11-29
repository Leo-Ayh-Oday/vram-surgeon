import { pathToFileURL } from 'node:url';

const stub = pathToFileURL('/home/fuqiang/LLM-Lo/docs/07_v2_evidence/frontend-c-r1-audit/axe-moderate-stub.mjs').href;
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@axe-core/playwright') return { url: stub, shortCircuit: true };
  return nextResolve(specifier, context);
}
