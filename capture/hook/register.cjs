'use strict';
// Preloaded with NODE_OPTIONS="--require <this file>" by the plugin's runner
// (skills/amikoo-run-tests/scripts/run.mjs).
// --require, not --import: a CommonJS preload does not go through ESM loaders. Playwright <1.4x
// restarts ESM projects with its own --experimental-loader, and an --import preload resolved through
// that loader deadlocks before the run starts.
// Node 22.15+ / 23.5+: one synchronous hook (module.registerHooks) covers require and import.
// Older Node (18.19+ / 20.6+): a Module._resolveFilename patch for require, plus module.register
// for import. AMIKOO_CAPTURE_LEGACY_HOOKS=1 forces the older path, to test it on a new Node.
const Module = require('node:module');
const { fileURLToPath, pathToFileURL } = require('node:url');
const core = require('./core.cjs');

if (core.isActive()) {
  const legacy = process.env.AMIKOO_CAPTURE_LEGACY_HOOKS === '1' || typeof Module.registerHooks !== 'function';
  core.debug(`pid ${process.pid} ${legacy ? 'legacy' : 'registerHooks'} argv1=${process.argv[1]}`);

  if (!legacy) {
    Module.registerHooks({
      resolve(specifier, context, nextResolve) {
        const importer = context.parentURL && context.parentURL.startsWith('file:') ? fileURLToPath(context.parentURL) : '';
        const target = core.redirectTarget(specifier, importer);
        if (!target) return nextResolve(specifier, context);
        const real = nextResolve(specifier, context);
        if (!real.url || !real.url.startsWith('file:')) return real;
        const realPath = fileURLToPath(real.url);
        // import → ESM wrapper, require → CJS wrapper, decided by the import conditions, not the extension
        // conditions is an array on some Node versions and a Set on others (22.17), so spread it.
        const esm = context.conditions ? [...context.conditions].includes('import') : realPath.endsWith('.mjs');
        const wrapper = core.wrapperFor(target, realPath, esm);
        core.debug(`${specifier} from ${importer} -> ${wrapper}`);
        return { url: pathToFileURL(wrapper).href, format: esm ? 'module' : 'commonjs', shortCircuit: true };
      },
    });
  } else {
    // require(): patch resolution. Playwright later wraps this same function for tsconfig paths
    // and calls through to it for everything else.
    const original = Module._resolveFilename;
    Module._resolveFilename = function (request, parent, isMain, options) {
      const target = core.redirectTarget(request, (parent && parent.filename) || '');
      if (target) {
        const realPath = original.call(this, request, parent, isMain, options);
        const wrapper = core.wrapperFor(target, realPath, false);
        core.debug(`(legacy cjs) ${request} from ${parent && parent.filename} -> ${wrapper}`);
        return wrapper;
      }
      return original.call(this, request, parent, isMain, options);
    };
    // import: an off-thread loader with the same rule.
    // Playwright before 1.41 runs ESM projects in a child started with its own --experimental-loader;
    // registering a second loader there deadlocks. Those runs go on without capture (trace only).
    const oldPlaywrightLoader = process.execArgv.concat((process.env.NODE_OPTIONS || '').split(/\s+/))
      .some((a) => /^--(experimental-)?loader/.test(a));
    if (oldPlaywrightLoader) {
      core.debug('old Playwright ESM loader present: ESM imports run without capture');
      process.env.AMIKOO_CAPTURE_SKIPPED = 'esm-loader';
    } else if (typeof Module.register === 'function') {
      Module.register(pathToFileURL(__dirname + '/loader.mjs').href);
    } else {
      core.debug('module.register unavailable (Node < 18.19): ESM projects run without capture');
    }
  }
}
