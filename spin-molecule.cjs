#!/usr/bin/env node

// Install with: npm install molstar@5.13.1 gl@8.1.6 pngjs@6
// On headless Linux, run this script under xvfb-run -a.
const { execFileSync } = require('node:child_process');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, extname, join, resolve } = require('node:path');
const { promisify } = require('node:util');
const { gunzip } = require('node:zlib');

const decompress = promisify(gunzip);
const size = { width: 960, height: 720 };
const usage =
    'Usage: node spin-molecule.cjs <structure.pdb|structure.cif|structure.cif.gz> [output.mp4] [seconds=6] [fps=30]';

async function main([input, output = 'spin.mp4', secondsArg = '6', fpsArg = '30']) {
    if (input === '--help' || input === '-h') {
        console.log(usage);
        return;
    }
    if (!input) throw new Error(usage);

    const compressed = extname(input).toLowerCase() === '.gz';
    const structureName = compressed ? input.slice(0, -3) : input;
    const format = {
        '.pdb': 'pdb',
        '.cif': 'mmcif',
        '.mmcif': 'mmcif',
    }[extname(structureName).toLowerCase()];
    if (!format) throw new Error('Use a local .pdb, .cif, or .mmcif structure file, optionally with .gz.');
    if (extname(output).toLowerCase() !== '.mp4') {
        throw new Error('The output filename must end in .mp4.');
    }

    const seconds = Number(secondsArg);
    const fps = Number(fpsArg);
    const frameCount = Math.round(seconds * fps);
    if (seconds <= 0 || !Number.isSafeInteger(fps) || fps < 1 ||
        !Number.isSafeInteger(frameCount) || frameCount < 2) {
        throw new Error('Use a positive duration and an integer FPS that produce at least two frames.');
    }

    const source = compressed
        ? (await decompress(await readFile(input))).toString('utf8')
        : await readFile(input, 'utf8');
    const { HeadlessPluginContext } = require('molstar/lib/commonjs/mol-plugin/headless-plugin-context');
    const { DefaultPluginSpec } = require('molstar/lib/commonjs/mol-plugin/spec');
    const plugin = new HeadlessPluginContext(
        { gl: require('gl'), pngjs: require('pngjs') },
        DefaultPluginSpec(),
        size,
    );

    let frameDir;
    try {
        await plugin.init();
        const { data, structure } = plugin.builders;
        const raw = await data.rawData({ data: source, label: basename(input) });
        const trajectory = await structure.parseTrajectory(raw, format);
        const model = await structure.createModel(trajectory);
        const structureNode = await structure.createStructure(model, { name: 'model', params: {} });
        await structure.representation.applyPreset(structureNode, 'auto');

        const canvas = plugin.canvas3d;
        canvas.commit(true);
        if (canvas.reprCount.value === 0) throw new Error('Mol* found no renderable structure.');
        canvas.requestCameraReset({ durationMs: 0 });
        canvas.tick(performance.now(), {
            isSynchronous: true,
            manualDraw: true,
            updateControls: false,
        });

        const camera = canvas.camera;
        const { position, target } = camera.getSnapshot();
        const distance = Math.hypot(
            position[0] - target[0],
            position[1] - target[1],
            position[2] - target[2],
        );
        const tilt = Math.PI / 15;
        const radius = distance * Math.cos(tilt);
        const height = distance * Math.sin(tilt);

        frameDir = await mkdtemp(join(tmpdir(), 'molstar-spin-'));
        console.log(`Rendering ${frameCount} frames at ${fps} fps…`);
        for (let frame = 0; frame < frameCount; frame++) {
            // Leave out 360 degrees so the first frame isn't repeated at the loop point.
            const angle = 2 * Math.PI * frame / frameCount;
            camera.setState({
                position: [
                    target[0] + radius * Math.sin(angle),
                    target[1] + height,
                    target[2] + radius * Math.cos(angle),
                ],
                up: [0, 1, 0],
            }, 0);
            await plugin.saveImage(join(frameDir, `frame-${String(frame).padStart(6, '0')}.png`), size);
        }

        execFileSync('ffmpeg', [
            '-hide_banner', '-loglevel', 'error', '-n',
            '-framerate', String(fps), '-start_number', '0',
            '-i', join(frameDir, 'frame-%06d.png'),
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            resolve(output),
        ], { stdio: 'inherit' });

        console.log(`Wrote ${resolve(output)}`);
    } finally {
        plugin.dispose();
        if (frameDir) await rm(frameDir, { recursive: true, force: true });
    }
}

main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
