import './build.mjs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const at = path => fileURLToPath(new URL(path, root));
await mkdir(at('dist/client'), { recursive: true });
await mkdir(at('dist/server'), { recursive: true });
await Promise.all([
  ...['index.html', 'src', 'vendor', 'db'].map(name => rename(at('dist/' + name), at('dist/client/' + name))),

]);

let worker = await readFile(at('server/index.js'), 'utf-8');
const { QUESTION_SEED_FILE, QUESTION_SEED_PDF } = process.env;
if (Boolean(QUESTION_SEED_FILE) !== Boolean(QUESTION_SEED_PDF)) throw new Error('Supply both seed files.');
if (QUESTION_SEED_FILE) {
  const batch = JSON.parse(await readFile(QUESTION_SEED_FILE, 'utf-8'));
  const sourceId = batch.problems[0].sourceId;
  if (batch.problems.some(problem => problem.sourceId !== sourceId)) throw new Error('Seed must use one original PDF.');
  const pdf = (await readFile(QUESTION_SEED_PDF)).toString('base64');
  worker = worker.replace('const initialPackage = null;', () => 'const initialPackage = ' + JSON.stringify({ sourceId, batch, pdf }) + ';');
}
await writeFile(at('dist/server/index.js'), worker);
