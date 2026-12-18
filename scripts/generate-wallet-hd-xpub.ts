import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  deriveAccountXpubFromMnemonic,
  upsertEnvValue,
  validateStagingXpub,
} from '../backend/wallet/xpub-tool';

const ENV_KEY = 'WALLET_HD_XPUB';
const DEFAULT_ENV_FILE = '.env.local.staging';
const STAGING_ENV_BASENAME = '.env.local.staging';

interface Options {
  help: boolean;
  writeEnv: boolean;
  envFile: string;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function parseArgs(argv: string[]): Options {
  let help = false;
  let writeEnv = false;
  let envFile = path.resolve(process.cwd(), DEFAULT_ENV_FILE);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--write-env') {
      writeEnv = true;
    } else if (arg === '--env-file') {
      const value = argv[++i];
      if (!value) fail('Error: --env-file requires a path.');
      envFile = path.resolve(process.cwd(), value);
    } else {
      // Never echo the received value: it might be a secret pasted by mistake.
      fail('Unexpected argument. Do not pass a mnemonic or any secret on the command line.');
    }
  }

  return { help, writeEnv, envFile };
}

function printHelp(): void {
  process.stdout.write(
    [
      'Usage: node scripts/generate-wallet-hd-xpub.ts [--write-env] [--env-file <path>]',
      '',
      'Prompts for a BIP-39 mnemonic with terminal echo disabled, derives the',
      "PUBLIC account-level extended key at m/44'/60'/0'/0, and prints only the xpub.",
      '',
      '  --write-env           Also set WALLET_HD_XPUB in .env.local.staging',
      '  --env-file <path>     Target env file (must be named .env.local.staging)',
      '  -h, --help            Show this help',
      '',
      'The mnemonic is never echoed, logged, written, or passed as an argument.',
      '',
    ].join('\n')
  );
}

function assertSafeStagingEnvFile(envFile: string): void {
  if (!fs.existsSync(envFile)) {
    fail(`Error: env file not found: ${path.basename(envFile)}`);
  }
  if (path.basename(envFile) !== STAGING_ENV_BASENAME) {
    fail(`Error: refusing to write to "${path.basename(envFile)}"; only ${STAGING_ENV_BASENAME} is allowed.`);
  }

  const ignored = spawnSync('git', ['check-ignore', '-q', '--', envFile], {
    cwd: process.cwd(),
    stdio: 'ignore',
  });
  if (ignored.status !== 0) {
    fail(`Error: refusing to write to ${path.basename(envFile)} because it is not Git-ignored.`);
  }

  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', envFile], {
    cwd: process.cwd(),
    stdio: 'ignore',
  });
  if (tracked.status === 0) {
    fail(`Error: refusing to write to ${path.basename(envFile)} because it is tracked by Git.`);
  }
}

/**
 * Reads one line from a real TTY with echo disabled. Only ASCII letters and
 * spaces are accepted; all other characters (including paste control codes)
 * are ignored. The value is never written to the terminal.
 */
function readHiddenMnemonic(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      reject(new Error('Refusing to read a mnemonic from non-interactive stdin. Run this in a real terminal.'));
      return;
    }

    process.stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    let finished = false;

    const cleanup = (): void => {
      if (finished) return;
      finished = true;
      stdin.removeListener('data', onData);
      stdin.removeListener('error', onError);
      try {
        stdin.setRawMode(false);
      } catch {
        // Ignore terminals that cannot restore raw mode.
      }
      stdin.pause();
      process.stderr.write('\n');
    };

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          const collected = value;
          cleanup();
          resolve(collected);
          return;
        }
        if (char === '\u0003') {
          cleanup();
          reject(new Error('Aborted.'));
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        if (char === '\u0015') {
          value = '';
          continue;
        }
        if (/[A-Za-z ]/.test(char)) {
          value += char;
        }
      }
    };

    stdin.on('data', onData);
    stdin.on('error', onError);
  });
}

function writeEnvValue(envFile: string, xpub: string): void {
  const content = fs.readFileSync(envFile, 'utf8');
  const updated = upsertEnvValue(content, ENV_KEY, xpub);
  if (updated === content) return;
  fs.writeFileSync(envFile, updated, { encoding: 'utf8', mode: 0o600 });
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  let mnemonic = await readHiddenMnemonic(
    'Enter HD wallet mnemonic (input hidden, Enter to confirm): '
  );

  let xpub: string;
  try {
    if (!mnemonic.trim()) {
      throw new Error('No mnemonic entered.');
    }
    xpub = deriveAccountXpubFromMnemonic(mnemonic);
  } finally {
    mnemonic = '';
  }

  // Validates with the production wallet derivation code and proves indexes 0/1 differ.
  validateStagingXpub(xpub);

  if (options.writeEnv) {
    assertSafeStagingEnvFile(options.envFile);
    writeEnvValue(options.envFile, xpub);
    process.stderr.write(`[ok] ${ENV_KEY} updated in ${path.basename(options.envFile)} (all other values preserved).\n`);
  } else {
    process.stderr.write(`[ok] ${ENV_KEY} validated. Public xpub written to stdout only.\n`);
  }

  // The ONLY stdout output: the public extended key.
  process.stdout.write(`${xpub}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error.';
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
