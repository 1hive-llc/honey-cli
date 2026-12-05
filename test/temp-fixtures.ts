import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll } from 'vitest';

const directories: string[] = [];

export async function temporaryFixtureDirectory(name: string) {
  const directory = await mkdtemp(join('test', '.scratch-' + name));
  directories.push(directory);
  return directory;
}

afterAll(async () => {
  await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })));
});
