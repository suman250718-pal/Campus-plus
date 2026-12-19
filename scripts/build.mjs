import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

async function build() {
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await fs.mkdir(DIST_DIR, { recursive: true });

  await fs.copyFile(path.join(ROOT_DIR, 'index.html'), path.join(DIST_DIR, 'index.html'));
  await fs.copyFile(path.join(ROOT_DIR, 'styles.css'), path.join(DIST_DIR, 'styles.css'));
  await fs.cp(path.join(ROOT_DIR, 'src'), path.join(DIST_DIR, 'src'), { recursive: true });

  // Verify critical static assets exist in dist/
  for (const relPath of ['index.html', 'styles.css', 'src/app.js']) {
    const target = path.join(DIST_DIR, relPath);
    const stat = await fs.stat(target);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Build verification failed for dist/${relPath}`);
    }
  }

  console.log('Built Campus Pulse static bundle in dist/');
}

build().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
