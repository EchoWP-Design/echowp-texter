'use strict';
// Packen: nicht benötigte Electron-Dateien werden entfernt, alles andere bleibt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const afterPack = require('../tool/after-pack.cjs');

test('afterPack entfernt SwiftShader/Vulkan, lässt Programmdateien stehen', async () => {
  for (const platform of ['win32', 'linux']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-pack-'));
    const keep = platform === 'win32' ? ['EchoWP-Texter.exe', 'ffmpeg.dll', 'd3dcompiler_47.dll', 'libGLESv2.dll'] : ['echowp-texter', 'libffmpeg.so'];
    for (const f of [...afterPack.UNUSED[platform], ...keep]) fs.writeFileSync(path.join(dir, f), 'x');
    await afterPack({ appOutDir: dir, electronPlatformName: platform });
    assert.deepEqual(fs.readdirSync(dir).sort(), [...keep].sort());
  }
});

test('Installer-Liste: Tableiste wird mitgebaut', () => {
  const build = fs.readFileSync(path.join(__dirname, '..', 'tool', 'build-renderer.mjs'), 'utf8');
  assert.match(build, /'tabs\.html', 'tabs\.js'/);
});
