'use strict';
// electron-builder: nach dem Packen nicht benötigte Electron-Dateien entfernen (kleinerer Installer).
// SwiftShader/Vulkan dient nur als Software-Ersatz für WebGL und Vulkan; EchoWP-Texter zeichnet mit Canvas 2D.
const fs = require('node:fs');
const path = require('node:path');

const UNUSED = {
  win32: ['vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll'],
  linux: ['libvk_swiftshader.so', 'vk_swiftshader_icd.json', 'libvulkan.so.1'],
};

module.exports = async function afterPack(ctx) {
  let saved = 0;
  for (const f of UNUSED[ctx.electronPlatformName] || []) {
    const p = path.join(ctx.appOutDir, f);
    if (fs.existsSync(p)) {
      saved += fs.statSync(p).size;
      fs.rmSync(p);
    }
  }
  console.log(`  • nicht benötigte Electron-Dateien entfernt: ${(saved / 1048576).toFixed(1)} MB`);
};
module.exports.UNUSED = UNUSED;
