import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  try {
    const extensionDevelopmentPath = path.resolve(__dirname, '../../');
    const extensionTestsPath = path.resolve(__dirname, './suite/index');
    // `npm test -- --grep LT-` runs one test group.
    const grepAt = process.argv.indexOf('--grep');
    const grep = grepAt >= 0 ? process.argv[grepAt + 1] : undefined;
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv: grep ? { PINPOINT_TEST_GREP: grep } : undefined,
    });
  } catch (err) {
    console.error('Failed to run tests', err);
    process.exit(1);
  }
}

main();
