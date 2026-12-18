// ESM resolve hook for Node versions without module.registerHooks (see register.cjs).
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const core = createRequire(import.meta.url)('./core.cjs');

export async function resolve(specifier, context, nextResolve) {
  const importer = context.parentURL?.startsWith('file:') ? fileURLToPath(context.parentURL) : '';
  const target = core.redirectTarget(specifier, importer);
  if (!target) return nextResolve(specifier, context);
  const real = await nextResolve(specifier, context);
  if (!real.url?.startsWith('file:')) return real;
  const realPath = fileURLToPath(real.url);
  // import → ESM wrapper, require → CJS wrapper, decided by the import conditions, not the extension
  const esm = context.conditions ? [...context.conditions].includes('import') : realPath.endsWith('.mjs');
  const wrapper = core.wrapperFor(target, realPath, esm);
  core.debug(`(legacy esm) ${specifier} from ${importer} -> ${wrapper}`);
  return { url: pathToFileURL(wrapper).href, format: esm ? 'module' : 'commonjs', shortCircuit: true };
}
