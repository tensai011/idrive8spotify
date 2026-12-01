'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const { RenderClient, SOCKETS } = require('../runtime/renderd');
const panel = require('../runtime/panel');
const { Display } = require('../runtime/display');
const { Recorder } = require('../runtime/record');
const { theme } = require('../runtime/themes');
const { HmiText } = require('../runtime/hmi-text');
const { listSheet } = require('../runtime/sheet');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('app.json manifests declare ID7/ID8, renderer, and FrontCCU interface', () => {
    for (const id of ['spotify', 'm_copilot']) {
        const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', id, 'app.json'), 'utf8'));
        assert.strictEqual(cfg.version, '2.0.0');
        assert.deepStrictEqual(cfg.mguHmi, ['ID7', 'ID8']);
        assert.deepStrictEqual(cfg.mguNeeds, ['renderer']);
        assert.ok(cfg.signals && cfg.signals['de.bmw.infotainment.controlelements.FrontCCU'], id + ' missing FrontCCU signal');
        assert.ok(cfg.signals['de.bmw.infotainment.controlelements.FrontCCU']._optional, id + ' FrontCCU must be _optional');
    }
});

test('built dist packages contain valid ID8 + ID7 RHMI and Store metadata', () => {
    for (const id of ['spotify', 'm_copilot']) {
        const stage = path.join(ROOT, 'dist', id);
        const tgzPath = path.join(ROOT, 'dist', id + '@2.0.0.tgz');
        assert.ok(fs.existsSync(tgzPath), id + '@2.0.0.tgz exists');
        assert.ok(fs.existsSync(path.join(ROOT, 'dist', id + '@2.0.0.mgu')), id + '@2.0.0.mgu exists');

        const { execFileSync } = require('child_process');
        const pkg = JSON.parse(execFileSync('tar', ['-xOf', tgzPath, 'package/package.json'], { encoding: 'utf8' }));
        assert.deepStrictEqual(pkg.mguHmi, ['ID7', 'ID8']);
        assert.deepStrictEqual(pkg.mguNeeds, ['renderer']);
        assert.ok(pkg.productName, id + ' productName present');
        assert.ok(pkg.dependencies && pkg.dependencies['oap-sdk'], id + ' oap-sdk dependency present');

        const srcRhmi = path.join(stage, 'source', 'rhmiData');
        const appJson = JSON.parse(fs.readFileSync(path.join(srcRhmi, 'application.json'), 'utf8'));
        const descs = (appJson.application && appJson.application.uiDescriptions) || [];
        assert.ok(Array.isArray(descs), id + ' uiDescriptions is array');
        assert.ok(descs.some((d) => (d.hmi || []).includes('ID7')), id + ' lists ID7');
        assert.ok(descs.some((d) => (d.hmi || []).includes('ID8')), id + ' lists ID8');

        const id8JsonPath = path.join(srcRhmi, 'uiDescriptions', 'ID8', 'uiDescription.json');
        const id8XmlPath = path.join(srcRhmi, 'uiDescriptions', 'ID8', 'application.xml');
        const id7JsonPath = path.join(srcRhmi, 'uiDescriptions', 'ID7', 'uiDescription.json');
        const instId8Path = path.join(stage, 'rhmiData', 'uiDescription', 'uiDescription.json');
        assert.ok(fs.existsSync(id8JsonPath), id + ' ID8/uiDescription.json');
        assert.ok(fs.existsSync(id8XmlPath), id + ' ID8/application.xml');
        assert.ok(fs.existsSync(id7JsonPath), id + ' ID7/uiDescription.json');
        assert.ok(fs.existsSync(instId8Path), id + ' installed uiDescription.json');

        const id8XmlRaw = fs.readFileSync(id8XmlPath, 'utf8');
        assert.ok(/widget="LT_State_Wide_List"/.test(id8XmlRaw), id + ' ID8 xml uses LT_State_Wide_List');
        assert.ok(/widget="LT_Button_MediaEntry_1Row"/.test(id8XmlRaw), id + ' ID8 xml uses LT_Button_MediaEntry_1Row');
        assert.ok(/widget="LT_ScrollLabel"/.test(id8XmlRaw), id + ' ID8 xml uses LT_ScrollLabel');
        assert.ok(!/<property id="9"/.test(id8XmlRaw), id + ' ID8 xml omits ParentState (id=9)');
        assert.ok(/type="title">\s*<property id="2" value="1"\/>/.test(id8XmlRaw), id + ' ID8 xml title has Visible=1');

        const ep0 = appJson.application && appJson.application.entryPoints && appJson.application.entryPoints[0];
        assert.strictEqual(ep0 && ep0.availability, 'ENABLED', id + ' entryPoint[0] availability ENABLED');

        const manifest = JSON.parse(execFileSync('tar', ['-xOf', tgzPath, 'package/manifest.json'], { encoding: 'utf8' }));
        const requiredProxies = [
            'de.bmw.infotainment.certification.Certification',
            'de.bmw.infotainment.hmi.entrypoint2.EntryPoint2',
            'de.bmw.infotainment.hmi.entrypoint2.EntryPointManager2',
            'de.bmw.infotainment.hmi.hmicontext.HMIContext',
            'de.bmw.infotainment.hmi.hmicontext2.HMIContext2',
            'de.bmw.infotainment.hmi.remote2.RemoteHmi2',
            'de.bmw.infotainment.hmi.remote2.RemoteHmiApplication2',
            'de.bmw.infotainment.hmi.resourcemanagement2.ResourceBundle2',
            'de.bmw.infotainment.hmi.resourcemanagement2.ResourceManager2',
            'de.bmw.infotainment.hmi.resourcemanagement2.StringBundle2',
            'de.bmw.infotainment.hmi.usecasemanagement.UseCaseContext',
            'de.bmw.infotainment.telematic.oap.PrivateEntryPoint2',
            'de.bmw.infotainment.telematic.oap.AppStatus',
        ];
        for (const iface of requiredProxies) {
            assert.ok(manifest.proxies && manifest.proxies[iface], id + ' manifest missing proxy ' + iface);
        }
        assert.strictEqual(manifest.services && manifest.services['de.bmw.infotainment.telematic.oap.TriggersControl'], undefined, id + ' omits unused TriggersControl');

        const perms = JSON.parse(execFileSync('tar', ['-xOf', tgzPath, 'package/permissions.json'], { encoding: 'utf8' }));
        const aclKeys = (perms.masterAccessTable || []).map((e) => e.domain + '|' + e.interfaceName);
        for (const reqAcl of [
            'hmi.entrypoint2|de/bmw/infotainment/hmi/entrypoint2/EntryPointManager2',
            'hmi.resourcemanagement2|de/bmw/infotainment/hmi/resourcemanagement2/ResourceManager2',
            'hmi.resourcemanagement2|de/bmw/infotainment/hmi/resourcemanagement2/StringBundle2',
            'hmi.usecasemanagement|de/bmw/infotainment/hmi/usecasemanagement/UseCaseContext',
            'telematic.oapcontroller|de/bmw/infotainment/telematic/oapcontroller/OAPController',
            'de.bmw.infotainment.telematic.oap.appstart|de/bmw/infotainment/telematic/oap/appstart/AppStart',
            'de.bmw.infotainment.telematic.oap.privateEntryPoint_${APPNAME}|de/bmw/infotainment/telematic/oap/privateentrypoint/PrivateEntryPoint',
        ]) {
            assert.ok(aclKeys.includes(reqAcl), id + ' permissions missing ' + reqAcl);
        }

        const id8Raw = fs.readFileSync(id8JsonPath, 'utf8');
        const id8 = JSON.parse(id8Raw);
        assert.ok(/appHmiID8/.test(id8Raw), id + ' ID8 has appHmiID8 sentinel');
        assert.ok(/PrimaryText/.test(id8Raw), id + ' ID8 uses PrimaryText');

        // ID8 widgets must not carry ParentState property
        const walk = (node) => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) { node.forEach(walk); return; }
            if (node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties)) {
                assert.strictEqual(node.properties['9'], undefined, id + ' ID8 component has ParentState=9');
                assert.strictEqual(node.properties.ParentState, undefined, id + ' ID8 component has ParentState');
            }
            Object.values(node).forEach(walk);
        };
        walk(id8);
    }

    const repo = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
    assert.strictEqual(repo.shared, undefined, 'mgu-repo.json shared must live under apps.build.shared');
    assert.ok(Array.isArray(repo.apps && repo.apps.build && repo.apps.build.shared) && repo.apps.build.shared.includes('kit/runtime/'), 'mgu-repo.json has apps.build.shared');
});

test('RenderClient prioritizes mgu-render socket, parses 13-word X_READY, and premultiplies RGBA in native mode', () => {
    assert.strictEqual(SOCKETS[0], '/run/mgu-render/render.sock');
    const rc = new RenderClient('spotify', { info() {}, warn() {}, error() {}, debug() {} }, { native: true });
    const written = [];
    rc.ready = true;
    rc.connected = true;
    rc._write = (b) => { written.push(Buffer.from(b)); return true; };

    // Build 13 u32 X_READY (52 bytes) + 4 u32 E.READY (16 bytes)
    const xr = Buffer.alloc(52);
    xr.writeUInt32LE(1, 0);        // version
    xr.writeUInt32LE(3, 4);        // layer | embed
    xr.writeUInt32LE(1 | 8, 8);    // touch=1, controller=0, pixmaps=8
    // embedBox at 12..27
    xr.writeInt32LE(0, 12); xr.writeInt32LE(76, 16); xr.writeUInt32LE(2880, 20); xr.writeUInt32LE(764, 24);
    // appArea at 28..43
    xr.writeInt32LE(0, 28); xr.writeInt32LE(76, 32); xr.writeUInt32LE(2880, 36); xr.writeUInt32LE(764, 40);
    xr.writeUInt32LE(1024, 44);    // maxPixmap
    xr.writeUInt32LE(60000, 48);   // refreshMhz

    const er = Buffer.alloc(16);
    er.writeUInt32LE(1, 0); er.writeUInt32LE(2880, 4); er.writeUInt32LE(960, 8); er.writeUInt32LE(1, 12);

    const frameMsg = (type, payload) => {
        const h = Buffer.alloc(8);
        h.writeUInt32LE(type, 0); h.writeUInt32LE(payload.length, 4);
        return Buffer.concat([h, payload]);
    };
    rc._data(Buffer.concat([frameMsg(0x4d520101, xr), frameMsg(101, er)]));

    assert.strictEqual(rc.native, true);
    assert.strictEqual(rc.info.touch, true);
    assert.strictEqual(rc.info.controller, false);
    assert.deepStrictEqual(rc.info.appArea, { x: 0, y: 76, w: 2880, h: 764 });
    assert.strictEqual(rc.info.maxPixmap, 1024);
    assert.strictEqual(rc.info.refreshMhz, 60000);
    assert.deepStrictEqual(rc.screen, { w: 2880, h: 960 });

    // Test premultiply in native mode (OP 10)
    const { setImage } = require('../runtime/record');
    const rgba = Buffer.from([200, 100, 50, 128]);
    const id = 9991;
    setImage(id, 1, 1, rgba);
    written.length = 0;
    rc._ensureImage(id);
    assert.strictEqual(written.length, 1);
    const pkt = written[0];
    assert.strictEqual(pkt.readUInt32LE(0), 10);
    assert.strictEqual(pkt[20], (200 * 128 + 127) / 255 | 0);
    assert.strictEqual(pkt[21], (100 * 128 + 127) / 255 | 0);
    assert.strictEqual(pkt[22], (50 * 128 + 127) / 255 | 0);
    assert.strictEqual(pkt[23], 128);
});

test('panel.js resolves 14.9" ID8 display', () => {
    const p = panel.resolve('14.9');
    assert.strictEqual(p.key, '14.9');
    assert.strictEqual(p.inches, 14.9);
    assert.strictEqual(p.widthMm, 353.8);
});

test('Display places ID8 surface in [0, 76, 2880, 764], skips ID7 cutouts, and parses SOME/IP FrontCCU enums', () => {
    const ui = {
        isId8: true,
        rhmi: { getByName: () => null },
        onVisible() {},
        isVisible: () => true,
        hasFocus: () => true,
        visible() {},
        _invalidate() {},
    };
    const settings = {
        get: (k) => (k === 'layout' ? 'full' : k === 'renderer' ? 'auto' : null),
        item: (k) => ({ key: k }),
        onChange() {},
    };
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const disp = new Display(ui, quiet, { id: 'spotify', title: 'Spotify', screens: [{ name: 'MAIN', kind: 'canvas', buttons: [] }] }, settings, () => theme('afterglow'));

    let placed = null;
    disp.gpu = {
        ready: true, native: true, touch: true,
        screen: { w: 2880, h: 960 },
        info: { appArea: { x: 0, y: 76, w: 2880, h: 764 }, touch: true, controller: false },
        place(pl) { placed = pl; },
        grab() {}, show() {}, claim() {}, frame() {},
    };
    disp._panel();
    assert.strictEqual(disp.isId8(), true);
    assert.strictEqual(disp.panel.key, '14.9');
    assert.deepStrictEqual(disp.appBox(), { x: 0, y: 76, w: 2880, h: 764 });
    disp._place();
    assert.strictEqual(placed.x, 0);
    assert.strictEqual(placed.y, 76);
    assert.strictEqual(placed.w, 2880);
    assert.strictEqual(placed.h, 764);
    assert.strictEqual(placed.full, true);
    assert.strictEqual(disp.geo().left, 0);
    assert.strictEqual(disp.geo().statusH, 0);

    // _drawChrome on ID8 fills full header and does not error
    const rec = new Recorder(1600, 520, { textScale: placed.scale });
    rec.chrome = { tabs: { tabs: ['Playing', 'Library'], sel: 0, badges: [] } };
    disp.app = {
        name: 'MAIN', softImage: async () => {}, w: 1600, h: 520, textScale: placed.scale,
        words: new Uint32Array(rec.words()), atlases: new Set(), ramps: new Set(),
        layersUsed: new Set(), images: new Set(), tabs: rec.chrome.tabs, reaches: false,
    };
    const out = disp._compose();
    assert.ok(out.words().length > 0);
    assert.strictEqual(disp.headEnd, 2880);

    // FrontCCU SOME/IP enum strings + numeric values
    disp.tabInfo = { tabs: ['A', 'B'], sel: 0, badges: [] };
    disp.pageTargets = [];
    let turned = 0;
    disp._ccu({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 'KEIN_TASTER_GEDRUECKT', frontRotaryEncoderDeflection: 'KEINE_BETAETIGUNG' });
    disp._ccu({ frontRotaryEncoderOperation: 11, frontRotaryEncoderPushButton: 'DREHGEBER_KURZ_GEDRUECKT', frontRotaryEncoderDeflection: 'OST_KURZ_GEDRUECKT' });
    assert.ok(disp.focusKey !== null || turned === 0);
    assert.strictEqual(disp.ccuLast.pb, 'DREHGEBER_KURZ_GEDRUECKT');
    assert.strictEqual(disp.ccuLast.df, 'OST_KURZ_GEDRUECKT');
});

test('Ui + wireSettings map ID8 cells, skip checked/selected, and cycle settings', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
    const uiMatch = src.match(/const ID8_CELLS =[\s\S]*?\nclass Ui[\s\S]*?\n}\n/);
    const wsMatch = src.match(/function wireSettings\(ctx\) \{[\s\S]*?\n}\n/);
    assert.ok(uiMatch && wsMatch, 'extract Ui and wireSettings from mgu.js');

    const log = { info() {}, warn() {}, error() {}, debug() {} };
    const { Ui } = new Function('log', 'HmiText', 'RHMI_RES', 'RUN_TAG', 'fs', 'path', uiMatch[0] + '\nreturn { Ui };')(log, HmiText, '', 't', fs, path);
    const spec = { version: '2.0.0', screens: [] };
    const wireSettings = new Function('listSheet', 'SPEC', wsMatch[0] + '\nreturn wireSettings;')(listSheet, spec);

    const calls = [];
    const comps = {
        appHmiID8: { type: 'label' },
        BTN_SETTINGS: { type: 'button', on() {} },
        SET_THEME: {
            type: 'button',
            _handlers: {},
            on(ev, fn) { this._handlers[ev] = fn; },
            setValue(row, cell, val, type) { calls.push(['setValue', 'SET_THEME', row, cell, val, type]); return Promise.resolve(); },
            setProperty(p, v) { calls.push(['setProperty', 'SET_THEME', p, v]); return Promise.resolve(); },
        },
        SET_DEMO: {
            type: 'button',
            _handlers: {},
            on(ev, fn) { this._handlers[ev] = fn; },
            setValue(row, cell, val, type) { calls.push(['setValue', 'SET_DEMO', row, cell, val, type]); return Promise.resolve(); },
        },
    };
    const app = { rhmiApplication: { getByName: (n) => comps[n] || null } };
    const ui = new Ui(app);
    assert.strictEqual(ui.isId8, true);

    await ui.checked('SET_DEMO', true);
    await ui.selected('SET_THEME', 1);
    assert.strictEqual(calls.length, 0, 'checked and selected skipped on ID8');

    const vals = { theme: 'afterglow', demo: false };
    const schema = [
        { key: 'theme', label: 'Theme', type: 'choice', default: 'afterglow', options: [['afterglow', 'Afterglow'], ['m', 'M Tricolour']] },
        { key: 'demo', label: 'Demo mode', type: 'bool', default: false },
    ];
    const settings = {
        schema,
        item: (k) => schema.find((s) => s.key === k),
        get: (k) => vals[k],
        display: (k) => (k === 'theme' ? (vals[k] === 'm' ? 'M Tricolour' : 'Afterglow') : vals[k] ? 'On' : 'Off'),
        cycle(k) {
            if (k === 'demo') vals.demo = !vals.demo;
            else vals.theme = vals.theme === 'afterglow' ? 'm' : 'afterglow';
        },
        onChange() {},
        shown: () => true,
    };
    const ctx = { ui, settings, display: { sheet: null, openSheet: () => false } };
    await wireSettings(ctx);

    assert.ok(calls.some((c) => c[1] === 'SET_THEME' && c[3] === 'PrimaryText' && c[4] === 'Theme'));
    assert.ok(calls.some((c) => c[1] === 'SET_THEME' && c[3] === 'FrequencyText' && c[4] === 'Afterglow'));
    assert.ok(calls.some((c) => c[1] === 'SET_THEME' && c[3] === 'FrequencyVisible' && c[4] === true));

    calls.length = 0;
    comps.SET_THEME._handlers.action({});
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(vals.theme, 'm');
    assert.ok(calls.some((c) => c[1] === 'SET_THEME' && c[3] === 'FrequencyText' && c[4] === 'M Tricolour'));

    // Also verify FrontCCU interface name and ID8 OnlineApp lifecycle hooks in mgu.js
    assert.ok(src.includes('if (!app._initialized || !app._appStatusService) return Promise.resolve();'));
    assert.ok(src.includes('de.bmw.infotainment.controlelements.FrontCCU'));
    assert.ok(src.includes("app.on('initialized'"));
    assert.ok(src.includes('ep.init()') && src.includes("ep.setAvailability('ENABLED')"));
    assert.ok(src.includes('app.getVisibilityData'));
});

test('mgu.js waits for async initialized event, enables EntryPoint, registers active, and opens MAIN on ID8', async () => {
    const EventEmitter = require('events');
    const Module = require('module');
    const stage = path.join(ROOT, 'dist', 'spotify', 'source');
    const appJson = JSON.parse(fs.readFileSync(path.join(stage, 'rhmiData', 'application.json'), 'utf8'));
    const epUuid = appJson.application.entryPoints[0].uuid;

    const trace = [];
    const comps = {};
    const makeComp = (name) => (comps[name] || (comps[name] = Object.assign(new EventEmitter(), {
        name,
        type: /^(BTN|SET)_/.test(name) ? 'button' : 'label',
        setValue: () => Promise.resolve(),
        setProperty: () => Promise.resolve(),
        updateResources: () => { trace.push('updateResources:' + name); return Promise.resolve(); },
    })));
    const rhmi = Object.assign(new EventEmitter(), {
        getByName: (n) => makeComp(n),
        mapEntryState: (uuid, st) => { trace.push('mapEntryState:' + uuid + ':' + st.name); return Promise.resolve(); },
        openEntryState: (uuid) => { trace.push('openEntryState:' + uuid); return Promise.resolve(); },
        closeState: () => Promise.resolve(),
    });

    class FakeOnlineApp extends EventEmitter {
        constructor() {
            super();
            this.rhmiApplication = null;
            this.appDescription = appJson;
            this.isInitialized = false;
            this.appStatusService = {};
        }
        start() {
            trace.push('start');
            // Simulate ID8 oap-sdk: start() resolves before 'initialized' emits
            setTimeout(() => {
                this.rhmiApplication = rhmi;
                trace.push('emit:initialized');
                this.emit('initialized');
            }, 25);
            return Promise.resolve();
        }
        getEntryPoints() {
            return [{
                getDescription: () => ({ uuid: epUuid, name: 'SPOTIFY_ENTRY' }),
                init: () => { trace.push('ep.init'); return Promise.resolve(); },
                setAvailability: (v) => { trace.push('ep.setAvailability:' + v); return Promise.resolve(); },
            }];
        }
        getVisibilityData() { return { reason: 'ENTRY_POINT' }; }
        getLastExecutedEntryPointUuid() { return epUuid; }
        registerActive() { trace.push('registerActive'); return Promise.resolve(); }
        initialized() { this.isInitialized = true; trace.push('initialized'); return Promise.resolve(); }
        destroyBundles() { return Promise.resolve(); }
    }

    const realLoad = Module._load;
    const mguPath = path.join(stage, 'javascript', 'kit', 'mgu.js');
    delete require.cache[require.resolve(mguPath)];
    Module._load = function (req) {
        if (req === 'oap-sdk') {
            return {
                OnlineApp: FakeOnlineApp,
                logging: { getSDKLogger: () => ({ info() {}, warn() {}, error() {}, debug() {} }) },
            };
        }
        return realLoad.apply(this, arguments);
    };
    let ctx;
    try {
        const mgu = require(mguPath);
        ctx = await mgu.run({ async start() { trace.push('impl.start'); } });
    } finally {
        Module._load = realLoad;
        delete require.cache[require.resolve(mguPath)];
    }

    await new Promise((r) => setTimeout(r, 20));
    assert.ok(ctx && ctx.ui && ctx.ui.isId8, 'Ui detected ID8 via appHmiID8');
    assert.ok(trace.includes('ep.init'), 'called ep.init()');
    assert.ok(trace.includes('ep.setAvailability:ENABLED'), 'called ep.setAvailability(ENABLED)');
    assert.ok(trace.includes('mapEntryState:' + epUuid + ':MAIN'), 'mapped entry state to MAIN');
    assert.ok(trace.indexOf('registerActive') >= 0 && trace.indexOf('registerActive') < trace.indexOf('initialized'), 'registerActive called before initialized()');
    assert.ok(trace.includes('openEntryState:' + epUuid), 'opened entry state on launch');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try {
            await fn();
            console.log('ok   ' + name);
        } catch (e) {
            failed++;
            console.log('FAIL ' + name + '\n     ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n     ') : e));
        }
    }
    console.log(failed ? failed + ' of ' + tests.length + ' failed' : 'all ' + tests.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
