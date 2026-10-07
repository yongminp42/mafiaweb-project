import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sampleRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(sampleRoot, '..');
const checkOnly = process.argv.includes('--check');

const files = [
  ['templates/auth/login.html', 'src/main/resources/templates/auth/login.html'],
  ['templates/auth/signup.html', 'src/main/resources/templates/auth/signup.html'],
  ['templates/rooms/list.html', 'src/main/resources/templates/rooms/list.html'],
  ['templates/rooms/create.html', 'src/main/resources/templates/rooms/create.html'],
  ['templates/rooms/access.html', 'src/main/resources/templates/rooms/access.html'],
  ['templates/rooms/detail.html', 'src/main/resources/templates/rooms/detail.html'],
  ['templates/users/detail.html', 'src/main/resources/templates/users/detail.html'],
  ['templates/fragments/user-menu.html', 'src/main/resources/templates/fragments/user-menu.html'],
  ['templates/rooms/room-card.html', 'src/main/resources/templates/rooms/room-card.html'],
  ['static/css/tailwind.css', 'src/main/resources/static/css/tailwind.css'],
  ['static/js/room-chat-ui.js', 'src/main/resources/static/js/room-chat-ui.js'],
  ['static/js/room-game-ui.js', 'src/main/resources/static/js/room-game-ui.js'],
  ['static/js/room-list.js', 'src/main/resources/static/js/room-list.js'],
  ['static/js/room-mobile-layout.js', 'src/main/resources/static/js/room-mobile-layout.js'],
  ['static/js/room-participants-ui.js', 'src/main/resources/static/js/room-participants-ui.js']
];

const differences = [];
for (const [sourceRelative, targetRelative] of files) {
  const source = path.join(sampleRoot, sourceRelative);
  const target = path.join(repositoryRoot, targetRelative);
  if (!fs.existsSync(source)) {
    throw new Error(`Missing allowlisted source file: ${sourceRelative}`);
  }

  const sourceContent = fs.readFileSync(source);
  if (checkOnly) {
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(sourceContent)) {
      differences.push(targetRelative);
    }
    continue;
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, sourceContent);
}

if (checkOnly && differences.length > 0) {
  console.error(`Frontend sync is out of date:\n${differences.map(file => `- ${file}`).join('\n')}`);
  process.exitCode = 1;
} else if (checkOnly) {
  console.log(`Frontend sync is current (${files.length} allowlisted files).`);
} else {
  console.log(`Synchronized ${files.length} allowlisted frontend files into src/main.`);
}
