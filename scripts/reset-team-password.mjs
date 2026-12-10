import { readFileSync } from 'node:fs';
import { resetProfilePassword } from '../lib/team.mjs';

const handle = process.argv[2]?.replace(/^@/, '').toLowerCase();
if (!handle || process.stdin.isTTY) {
  console.error('Informe o @nome e envie a nova senha pela entrada padrão.');
  process.exitCode = 1;
} else {
  try {
    await resetProfilePassword(handle, readFileSync(0, 'utf8').replace(/\r?\n$/, ''));
    console.log('Senha redefinida. Sessões anteriores encerradas.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
