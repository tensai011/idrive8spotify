'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

const JSON_FILES = [
    'package.json',
    'metadata.json',
    'mgu-repo.json',
    'apps/spotify/app.json',
    'apps/m_copilot/app.json',
];

const JS_DIRS = [
    'apps/spotify',
    'apps/m_copilot',
    'kit/runtime',
    'kit/tools',
    'kit/platform',
    'kit/emu/web',
];

const SKIP_FILES = new Set([
    path.join('kit', 'emu', 'web', 'gfx', 'mgu-gfx-wasm.js'),
]);

const ESM_FILES = new Set([
    path.join('kit', 'emu', 'web', 'emu-app.js'),
    path.join('kit', 'emu', 'web', 'gfx', 'mgu-gfx.js'),
]);

function walkJs(dir, out) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
        if (ent.name === 'node_modules' || ent.name === 'dist') continue;
        const rel = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            walkJs(rel, out);
        } else if (ent.isFile() && ent.name.endsWith('.js') && !SKIP_FILES.has(rel)) {
            out.push(rel);
        }
    }
}

let errors = 0;
function fail(msg) {
    errors++;
    console.error('LINT ERROR: ' + msg);
}

for (const rel of JSON_FILES) {
    const abs = path.join(ROOT, rel);
    try {
        JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch (e) {
        fail(rel + ': invalid JSON: ' + e.message);
    }
}

const locDir = path.join(ROOT, 'kit', 'localization');
if (fs.existsSync(locDir)) {
    for (const f of fs.readdirSync(locDir)) {
        if (f.endsWith('.json')) {
            const rel = path.join('kit', 'localization', f);
            try {
                JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
            } catch (e) {
                fail(rel + ': invalid JSON: ' + e.message);
            }
        }
    }
}

const jsFiles = [];
for (const d of JS_DIRS) walkJs(d, jsFiles);

for (const rel of jsFiles) {
    const abs = path.join(ROOT, rel);
    if (ESM_FILES.has(rel)) {
        const res = spawnSync(process.execPath, ['--input-type=module', '--check'], {
            input: fs.readFileSync(abs, 'utf8'),
            encoding: 'utf8',
        });
        if (res.status !== 0) fail(rel + ': ' + (res.stderr || res.stdout || 'syntax error').trim());
    } else {
        try {
            execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' });
        } catch (e) {
            fail(rel + ': ' + ((e.stderr && e.stderr.toString()) || e.message).trim());
        }
    }
}

const pyRes = spawnSync('python3', ['-m', 'py_compile', path.join(ROOT, 'kit', 'tools', 'build.py')], {
    encoding: 'utf8',
});
if (pyRes.status !== 0) {
    fail('kit/tools/build.py: ' + (pyRes.stderr || pyRes.stdout || 'python compile error').trim());
}

if (errors) {
    console.error(errors + ' lint error(s) found');
    process.exit(1);
}
console.log('lint ok: ' + jsFiles.length + ' js files, ' + JSON_FILES.length + '+ json files, build.py');
