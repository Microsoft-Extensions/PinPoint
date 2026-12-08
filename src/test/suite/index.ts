import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';

function findTests(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return findTests(full);
    }
    return entry.name.endsWith('.test.js') ? [full] : [];
  });
}

export function run(): Promise<void> {
  const grep = process.env.PINPOINT_TEST_GREP;
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 20000, ...(grep ? { grep } : {}) });
  const roots = [path.resolve(__dirname), path.resolve(__dirname, '../unit')];
  for (const root of roots) {
    findTests(root).forEach((file) => mocha.addFile(file));
  }

  return new Promise((resolve, reject) => {
    try {
      mocha.run((failures) => {
        if (failures > 0) {
          reject(new Error(`${failures} tests failed.`));
        } else {
          resolve();
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}
