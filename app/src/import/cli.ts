import { config } from '../config';
import { runImport } from './pipeline';

async function main(): Promise<void> {
  const file = process.argv[2] ?? config.IMPORT_SOURCE;
  console.log(`[import] 源文件 ${file}`);
  const result = await runImport(file);
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error('[import] 失败', err);
  process.exit(1);
});
