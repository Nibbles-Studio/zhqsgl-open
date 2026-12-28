#!/usr/bin/env node
'use strict';

const {
  ENV_VARS,
  InitError,
  createMemoryStore,
  exitCodeFor,
  helpText,
  initialize,
  parseArgs,
  scrub,
  validateCloudTarget,
} = require('./init-lib');

async function main(argv, env) {
  const sourceEnv = env || process.env;
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    return finishError(error, sourceEnv);
  }

  if (parsed.help) {
    process.stdout.write(`${helpText()}\n`);
    return 0;
  }

  let store = createMemoryStore();
  let target = 'memory';
  const secrets = [
    sourceEnv[ENV_VARS.adminPassword],
    sourceEnv[ENV_VARS.demoPassword],
    sourceEnv[ENV_VARS.secretId],
    sourceEnv[ENV_VARS.secretKey],
  ];

  try {
    if (parsed.mode === 'apply') {
      target = 'cloudbase';
      validateCloudTarget({
        target,
        targetEnvId: parsed.targetEnvId,
        confirmEnvId: parsed.confirmEnvId,
        env: sourceEnv,
        credentials: {
          secretId: sourceEnv[ENV_VARS.secretId],
          secretKey: sourceEnv[ENV_VARS.secretKey],
        },
      });
      const { createCloudBaseStore } = require('./cloudbase-store');
      store = createCloudBaseStore({
        envId: parsed.targetEnvId,
        credentials: {
          secretId: sourceEnv[ENV_VARS.secretId],
          secretKey: sourceEnv[ENV_VARS.secretKey],
        },
        password: sourceEnv[ENV_VARS.adminPassword],
      });
    }

    const result = await initialize({
      mode: parsed.mode,
      target,
      targetEnvId: parsed.targetEnvId,
      confirmEnvId: parsed.confirmEnvId,
      env: sourceEnv,
      credentials: {
        secretId: sourceEnv[ENV_VARS.secretId],
        secretKey: sourceEnv[ENV_VARS.secretKey],
      },
      store,
    });
    process.stdout.write(`${scrub(JSON.stringify(result, null, 2), secrets)}\n`);
    return result.ok ? 0 : 2;
  } catch (error) {
    return finishError(error, sourceEnv);
  }
}

function finishError(error, env) {
  const body = {
    ok: false,
    applied: false,
    code: error && error.code ? error.code : 'INIT_FAILED',
    message: error && error.message ? error.message : '初始化失败，没有写入成功。',
  };
  const secrets = [
    env && env[ENV_VARS.adminPassword],
    env && env[ENV_VARS.demoPassword],
    env && env[ENV_VARS.secretId],
    env && env[ENV_VARS.secretKey],
  ];
  process.stderr.write(`${scrub(JSON.stringify(body, null, 2), secrets)}\n`);
  return exitCodeFor(error instanceof InitError ? error : body);
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exit(code);
  }).catch((error) => {
    process.stderr.write(`${JSON.stringify({
      ok: false,
      applied: false,
      code: 'INIT_FAILED',
      message: error && error.message ? error.message : '初始化失败',
    })}\n`);
    process.exit(1);
  });
}

module.exports = { main };
