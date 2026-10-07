import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
const templates = {
  'login-tailwind.html': 'auth/login.html',
  'signup-tailwind.html': 'auth/signup.html',
  'rooms-lobby.html': 'rooms/list.html',
  'rooms-new-tailwind.html': 'rooms/create.html',
  'rooms-317-access-tailwind.html': 'rooms/access.html',
  'rooms-314-host-tailwind.html': 'rooms/detail.html',
  'users-42-profile-tailwind.html': 'users/detail.html'
};
for (const [source, target] of Object.entries(templates)) {
  const output = path.join(root, 'templates', target);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.copyFileSync(path.join(root, source), output);
}
console.log('Prepared seven route templates inside sample/templates.');
