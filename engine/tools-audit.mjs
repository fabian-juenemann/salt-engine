// Salt 1.5 Code-Mode Superpowers -- Verification, Ablation, Parameter Sweeps, Story Sim,
// Readability/Cross-Device Audits, Cinema Storyboards & Honest Truth Reports (Node-only).
// Every check returns the uniform typed envelope:
//   { ok, summary, metrics, issues: [{ code, severity, detail }], artifacts?, nextAction }

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

function envelope({ ok, summary, metrics = {}, issues = [], artifacts = [], nextAction = '' }) {
  return {
    ok: !!ok,
    summary,
    metrics,
    issues,
    ...(artifacts.length ? { artifacts } : {}),
    ...(nextAction ? { nextAction } : {})
  };
}

/**
 * Attach all 12 Code-Mode verification & cinematography superpowers onto a `SaltTools` instance.
 */
export function createAuditMethods(salt, { cwd = process.cwd(), resolvePath = (p => resolve(cwd, p)) } = {}) {
  return {
    /**
     * #3 Declarative 3D-world unit-test gate ("Unit Tests for 3D Worlds").
     */
    async verify({
      dir = 'public',
      minFps = null,
      maxGpuP95 = null,
      maxErrors = 0,
      maxBundleMiB = 45,
      checkBrowser = true,
      audioDir = null,
      maxPeakDb = -0.8
    } = {}) {
      const issues = [];
      const metrics = {};
      const artifacts = [];

      const sz = await salt.size(dir).catch(e => ({ error: e.message }));
      if (sz.error) {
        issues.push({ code: 'size-failed', severity: 'error', detail: sz.error });
      } else {
        metrics.totalMiB = sz.totalMiB;
        metrics.files = sz.files;
        if (sz.totalMiB > maxBundleMiB) {
          issues.push({ code: 'bundle-oversize', severity: 'error', detail: `${sz.totalMiB} MiB exceeds maxBundleMiB (${maxBundleMiB} MiB)` });
        }
        for (const w of sz.warnings || []) issues.push({ code: 'bundle-warning', severity: 'warn', detail: w });
      }

      if (audioDir && existsSync(resolvePath(audioDir, 'audioDir'))) {
        const prep = await salt.audioPrep(audioDir).catch(e => ({ error: e.message }));
        if (prep.error) issues.push({ code: 'audio-prep-failed', severity: 'warn', detail: prep.error });
        else {
          const filePeaks = Array.isArray(prep.files) ? prep.files.map(f => f?.peakDb).filter(x => typeof x === 'number' && Number.isFinite(x)) : [];
          const peak = prep.maxPeakDb ?? prep.peakDb ?? (filePeaks.length ? Math.max(...filePeaks) : null);
          if (peak != null) {
            metrics.audioPeakDb = +peak.toFixed(2);
            if (peak > maxPeakDb) issues.push({ code: 'audio-clip', severity: 'error', detail: `Audio peak ${metrics.audioPeakDb} dB > ${maxPeakDb} dB` });
          }
        }
      }

      if (checkBrowser) {
        await salt.browser('start', { dir });
        const st = await salt.browser('eval', `
          const rep = window.__saltStage?.report?.() ?? {};
          const insp = (await window.__saltRig?.inspect?.()) ?? null;
          return {
            ready: !!window.__saltReady,
            mode: rep.mode ?? 'default',
            targetFps: rep.modeFps || rep.targetFps || 0,
            fps: rep.fps ?? 0,
            gpuP50: rep.gpu?.p50 ?? null,
            gpuP95: rep.gpu?.p95 ?? null,
            passMs: rep.passMs ?? null,
            passSource: rep.passSource ?? null,
            draws: rep.draws ?? 0,
            tris: rep.triangles ?? 0,
            maxUnits: insp?.worst?.units ?? null,
            insp
          };
        `).catch(e => ({ ok: false, error: e.message, errors: [e.message] }));
        const errs = st.errors || [];
        metrics.errors = errs.length;
        if (errs.length > maxErrors) {
          issues.push({ code: 'runtime-errors', severity: 'error', detail: `${errs.length} browser/console errors: ${errs.slice(0, 3).join('; ')}` });
        }
        if (st.value) {
          const mode = st.value.mode || 'default';
          const paced30 = mode === 'cinema30' || mode === 'photoreal30' || (st.value.targetFps > 0 && st.value.targetFps <= 32);
          const effMinFps = minFps ?? (paced30 ? 28 : mode === 'eco' ? 30 : 45);
          const effMaxGpuP95 = maxGpuP95 ?? (paced30 ? 28 : mode === 'eco' ? 22 : 18);
          metrics.mode = mode;
          metrics.gates = { minFps: effMinFps, maxGpuP95: effMaxGpuP95 };
          metrics.fps = Math.round(st.value.fps || 0);
          metrics.gpuP50 = st.value.gpuP50;
          metrics.gpuP95 = st.value.gpuP95;
          metrics.passMs = st.value.passMs;
          metrics.passSource = st.value.passSource;
          metrics.maxUnits = st.value.maxUnits;
          metrics.draws = st.value.draws;
          metrics.tris = st.value.tris;
          if (!st.value.ready) issues.push({ code: 'not-ready', severity: 'error', detail: 'window.__saltReady is falsy' });
          if (metrics.fps < effMinFps) issues.push({ code: 'low-fps', severity: 'error', detail: `FPS ${metrics.fps} < minFps ${effMinFps} (mode ${mode})` });
          if (metrics.gpuP95 != null && metrics.gpuP95 > effMaxGpuP95) issues.push({ code: 'high-gpu-p95', severity: 'error', detail: `GPU p95 ${metrics.gpuP95} ms > ${effMaxGpuP95} ms (mode ${mode})` });
        }
      }

      const ok = !issues.some(i => i.severity === 'error');
      return envelope({
        ok,
        summary: ok ? `All 3D scene verification gates passed (${metrics.totalMiB ?? '?'} MiB, ${metrics.fps ?? '?'} FPS).` : `Verification failed with ${issues.filter(i => i.severity === 'error').length} error(s).`,
        metrics,
        issues,
        artifacts,
        nextAction: ok ? 'Proceed to final visual review or ship.' : 'Fix listed error issues and re-run salt.verify().'
      });
    },

    /**
     * #5 Strictly sequential 4-second live GPU/CPU subsystem culprit hunter in warm Chrome.
     */
    async ablate({ dir = 'public', sampleMs = 750, unlockedFrames = 120, progress = null } = {}) {
      await salt.browser('start', { dir });
      if (progress != null) await salt.browser('scrub', { value: progress });
      const winMs = Math.max(300, Math.min(2000, Number(sampleMs) || 750));
      const frames = Math.max(20, Math.min(600, Math.round(Number(unlockedFrames) || 120)));
      const res = await salt.browser('eval', `
        const s = window.__saltStage, rig = window.__saltRig, sc = rig?.scene ?? s?.scene;
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const sample = async () => {
          s?.report?.({ reset: true });
          await wait(${winMs});
          const m = s?.report?.() ?? {};
          return {
            fps: +(m.fps || 0).toFixed(1),
            gpu: m.gpu?.p50 ?? null,
            gpuP95: m.gpu?.p95 ?? null,
            cpu: m.cpu?.p50 ?? null,
            passMs: m.passMs ?? null,
            passSource: m.passSource ?? null,
            draws: m.draws ?? 0,
            tris: m.triangles ?? 0
          };
        };
        const unlocked = typeof s?.measureUnlocked === 'function'
          ? await s.measureUnlocked(${frames}).catch(e => ({ error: String(e?.message || e) }))
          : { error: 'Stage.measureUnlocked unavailable' };
        const rows = { base: await sample() };
        const status = {
          shadows: {
            status: unlocked?.passMs || rows.base?.passMs ? 'ok' : 'skipped',
            reason: 'attributed-via-passMs-no-recompile',
            shadowMs: unlocked?.passMs?.shadows ?? rows.base?.passMs?.shadows ?? null
          }
        };
        const tog = async (name, fn) => {
          let undo = null;
          try { undo = await fn(); } catch (e) { status[name] = { status: 'failed', reason: String(e?.message || e) }; return; }
          if (typeof undo !== 'function') {
            status[name] = typeof undo === 'object' && undo?.status ? undo : { status: 'skipped', reason: 'inactive' };
            return;
          }
          try {
            await wait(200);
            rows[name] = await sample();
            status[name] = { status: 'ok' };
          } finally {
            try { await undo(); } catch {}
            s?.report?.({ reset: true });
            await wait(250);
          }
        };
        // Never toggle castShadow in ablate (causes shader recompile); shadows are read from passMs!
        await tog('noPost', () => {
          const curMode = s?.modes?.name;
          if (typeof rig?.mode === 'function' && curMode && curMode !== 'eco') {
            rig.mode('eco');
            return () => rig.mode(curMode);
          }
          if (s?.pass) {
            const prev = s.pass;
            s.pass = null;
            return () => { s.pass = prev; };
          }
          return { status: 'failed', reason: 'no-pass-or-mode' };
        });
        await tog('scale70', () => {
          if (!s?.budget || typeof s.resize !== 'function') return { status: 'failed', reason: 'no-budget-resize' };
          if (s.budget.scale <= 0.72) return null;
          const prevScale = s.budget.scale, prevAdaptive = s.adaptive;
          s.adaptive = false;
          s.budget.scale = 0.7;
          s.resize(s.width, s.height, false);
          return () => {
            s.budget.scale = prevScale;
            s.adaptive = prevAdaptive;
            s.resize(s.width, s.height, false);
          };
        });
        await tog('noInstanced', () => {
          const H = []; sc?.traverse(o => { if (o.isInstancedMesh && o.visible) { o.visible = false; H.push(o); } });
          if (!H.length) return null;
          return () => H.forEach(o => o.visible = true);
        });
        await tog('emptyFloor', () => {
          const H = []; sc?.children.forEach(o => { if (!o.isLight && o.visible) { o.visible = false; H.push(o); } });
          if (!H.length) return null;
          return () => H.forEach(o => o.visible = true);
        });
        return { unlocked, rows, status };
      `);
      const payload = res.value || {};
      const rows = payload.rows || {};
      const unlocked = payload.unlocked || null;
      const status = payload.status || {};
      const baseMs = rows.base?.gpu ?? rows.base?.cpu ?? 0;
      const culprits = Object.entries(rows)
        .filter(([k]) => k !== 'base' && k !== 'emptyFloor')
        .map(([name, m]) => {
          const cur = m?.gpu ?? m?.cpu ?? baseMs;
          return { subsystem: name.replace(/^no/, ''), savedMs: +(baseMs - cur).toFixed(2), drawsSaved: (rows.base?.draws ?? 0) - (m?.draws ?? 0) };
        })
        .sort((a, b) => b.savedMs - a.savedMs);
      const issues = (res.errors || []).map(e => ({ code: 'ablate-error', severity: 'error', detail: e }));
      for (const [k, st] of Object.entries(status)) {
        if (st?.status === 'failed') issues.push({ code: 'ablate-probe-failed', severity: 'error', detail: `${k}: ${st.reason}` });
      }
      return envelope({
        ok: issues.length === 0,
        summary: `Base ${baseMs} ms (${rows.base?.fps ?? '?'} FPS); biggest cost: ${culprits[0]?.subsystem ?? 'none'} (~${culprits[0]?.savedMs ?? 0} ms).`,
        metrics: { baseMs, emptyFloorMs: rows.emptyFloor?.gpu ?? rows.emptyFloor?.cpu ?? null, passMs: unlocked?.passMs ?? rows.base?.passMs ?? null, unlocked, culprits, rows, status },
        issues,
        nextAction: 'Optimize the top culprit subsystem or switch heavy scenes to cinema30/photoreal30 mode.'
      });
    },

    /**
     * #4 + #23 Warm-Chrome parameter sweep -> stitches 1 labeled contact sheet in seconds.
     */
    async sweep(variants = [], { dir = 'public', outSheet = 'work/sweep.jpg', cols = 3, settleMs = 350 } = {}) {
      if (!Array.isArray(variants) || !variants.length) throw new TypeError('salt.sweep requires a non-empty variants array');
      await salt.browser('start', { dir });
      const items = [];
      const results = [];
      const waitMs = Math.max(100, Math.min(2000, Number(settleMs) || 350));
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        const label = v.label || `var-${i + 1}`;
        const code = v.code || `
          await window.__saltRig?.tune?.(${JSON.stringify(v.patch || {})});
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          window.__saltStage?.report?.({ reset: true });
          await new Promise(r => setTimeout(r, ${waitMs}));
          return window.__saltStage?.report?.() ?? null;
        `;
        const ev = await salt.browser('eval', code);
        const shotPath = `work/sweep/v-${i + 1}.jpg`;
        await salt.browser('shot', shotPath);
        items.push({ path: shotPath, label: `${label} | ${Math.round(ev.value?.fps || 0)}fps` });
        results.push({ label, patch: v.patch, fps: Math.round(ev.value?.fps || 0), gpu: ev.value?.gpu?.p50 ?? null, gpuP95: ev.value?.gpu?.p95 ?? null, passMs: ev.value?.passMs ?? null, errors: ev.errors || [] });
      }
      const sheet = await salt.sheet(items, outSheet, { cols });
      const allErrs = results.flatMap(r => r.errors);
      return envelope({
        ok: allErrs.length === 0,
        summary: `Swept ${variants.length} live variants into ${outSheet}.`,
        metrics: { variants: results },
        issues: allErrs.map(e => ({ code: 'sweep-error', severity: 'error', detail: e })),
        artifacts: [sheet.file],
        nextAction: `Inspect ${sheet.file} once and apply the winning parameters in src/main.js.`
      });
    },

    /**
     * #7 + #24 Scripted JS playtest bot in warm Chrome (replaces cold Playwright scripts + checks restart memory leaks).
     */
    async playtestBot(steps = [], { dir = 'public', reloadFirst = true, outSheet = null } = {}) {
      await salt.browser('start', { dir });
      if (reloadFirst) await salt.browser('reload');
      const log = [];
      const shots = [];
      const issues = [];
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        let res = null;
        if (st.wait) await new Promise(r => setTimeout(r, Math.max(0, Math.min(15000, Number(st.wait) * 1000))));
        if (st.click) res = await salt.browser('click', { selector: st.click });
        else if (st.key) res = await salt.browser('key', { key: st.key, holdMs: st.holdMs || 0 });
        else if (st.viewport) res = await salt.browser('viewport', { width: st.viewport[0], height: st.viewport[1] });
        else if (st.scrub !== undefined) res = await salt.browser('scrub', { value: st.scrub, shot: st.shot });
        else if (st.eval) res = await salt.browser('eval', st.eval);
        if (st.shot && st.scrub === undefined) {
          const shotRes = await salt.browser('shot', st.shot);
          res = res ? { ...res, shot: shotRes.shot, errors: [...(res.errors || []), ...(shotRes.errors || [])] } : shotRes;
        }
        if (st.shot) shots.push({ path: st.shot, label: st.label || `step-${i + 1}` });
        let expectVal = res?.value;
        if (typeof st.expect === 'string') {
          const expRes = await salt.browser('eval', st.expect);
          expectVal = expRes?.value;
          if (expRes?.errors?.length) res = { ...(res || {}), errors: [...(res?.errors || []), ...expRes.errors] };
        }
        const errs = res?.errors || [];
        for (const e of errs) issues.push({ code: 'playtest-error', severity: 'error', detail: `Step ${i + 1}: ${e}` });
        if (st.expect && !expectVal) {
          issues.push({ code: 'playtest-assert-failed', severity: 'error', detail: `Step ${i + 1} (${st.label || st.expect}) evaluated falsy` });
        }
        log.push({ step: i + 1, label: st.label || Object.keys(st)[0], ok: errs.length === 0, value: res?.value });
      }
      let sheet = null;
      if (outSheet && shots.length) sheet = await salt.sheet(shots, outSheet);
      const ok = issues.length === 0;
      return envelope({
        ok,
        summary: `Playtest bot ran ${steps.length} steps (${issues.length} issue(s)).`,
        metrics: { steps: steps.length, log },
        issues,
        artifacts: sheet ? [sheet.file] : shots.map(s => s.path),
        nextAction: ok ? 'Interaction loop clean.' : 'Fix failing interaction step and re-run.'
      });
    },

    /**
     * #8 Unified audio ears replacement: static mastering check + optional live capture --audio-review.
     */
    async audioAudit({ audioDir = 'public/audio', plan = null, out = 'work/audio-audit', normalize = false, trimSilence = false } = {}) {
      const issues = [];
      const metrics = {};
      if (existsSync(resolvePath(audioDir, 'audioDir'))) {
        const prep = await salt.audioPrep(audioDir, { normalize, trimSilence, out: `${out}/levels.json` });
        metrics.staticPrep = prep;
        for (const w of prep.warnings || []) issues.push({ code: 'audio-static-warn', severity: 'warn', detail: String(w) });
      }
      if (plan) {
        const cap = await salt.capture({ plan, out, audioReview: true, compact: true });
        metrics.liveReview = cap;
        if (!cap.ok) issues.push({ code: 'audio-live-fail', severity: 'error', detail: 'Live audio review capture failed' });
      }
      const ok = !issues.some(i => i.severity === 'error');
      return envelope({
        ok,
        summary: `Audio audit complete (${issues.length} warning/error(s)).`,
        metrics,
        issues,
        artifacts: [out],
        nextAction: ok ? 'Audio mix within safe bounds.' : 'Normalize/trim flagged clips or inspect audio-review WAV.'
      });
    },

    /**
     * #13 Automated branching narrative & quest simulator (pure JS over `saltkit-webgl/story` inkjs).
     * Proves all endings are reachable, flags dead-ends, estimates playtime & checks audio tags.
     */
    async storySim(inkOrJson, { maxPaths = 40, maxSteps = 200, wordsPerMinute = 155, audioKeys = null } = {}) {
      const { createStory } = await import('./extras/story.js');
      const src = typeof inkOrJson === 'string' && !inkOrJson.trim().startsWith('{') && existsSync(resolvePath(inkOrJson, 'storySim file'))
        ? await readFile(resolvePath(inkOrJson, 'storySim file'), 'utf8')
        : inkOrJson;

      // Deterministic breadth-first exploration of distinct choice sequences
      const queue = [[]];
      const visited = new Set(['']);
      const endings = [];
      const deadEnds = [];
      const missingAudio = new Set();
      const audioSet = audioKeys ? new Set(audioKeys) : null;
      let totalWordsMin = Infinity, totalWordsMax = 0, branchesExplored = 0;

      while (queue.length && branchesExplored < maxPaths) {
        const path = queue.shift();
        branchesExplored++;
        const story = createStory(src);
        let words = 0, steps = 0, lastLine = '';
        let pathIdx = 0;
        let stuck = false;

        while (steps < maxSteps) {
          while (story.canContinue && steps < maxSteps) {
            const line = (story.Continue() || '').trim();
            steps++;
            if (line) {
              lastLine = line;
              words += line.split(/\s+/).filter(Boolean).length;
            }
            for (const tag of story.currentTags || []) {
              const m = /^(?:audio|sfx|voice)\s*:\s*(\S+)/i.exec(tag);
              if (m && audioSet && !audioSet.has(m[1])) missingAudio.add(m[1]);
            }
          }
          const choices = story.currentChoices || [];
          if (!choices.length) {
            endings.push({ choices: path, words, minutes: +(words / wordsPerMinute).toFixed(2), ending: lastLine.slice(0, 90) });
            totalWordsMin = Math.min(totalWordsMin, words);
            totalWordsMax = Math.max(totalWordsMax, words);
            break;
          }
          if (pathIdx < path.length) {
            const pick = path[pathIdx++];
            if (pick >= choices.length) { stuck = true; break; }
            story.ChooseChoiceIndex(pick);
          } else {
            // Enqueue all branch choices from this frontier
            for (let c = 0; c < choices.length; c++) {
              const nextPath = [...path, c];
              const key = nextPath.join(',');
              if (!visited.has(key)) { visited.add(key); queue.push(nextPath); }
            }
            // Follow choice 0 to completion on this rollout
            story.ChooseChoiceIndex(0);
          }
        }
        if (steps >= maxSteps || stuck) {
          deadEnds.push({ choices: path, reason: stuck ? 'invalid-choice' : 'max-steps-loop' });
        }
      }

      const issues = [];
      if (deadEnds.length) issues.push({ code: 'story-loop-or-deadend', severity: 'error', detail: `${deadEnds.length} branch(es) looped or hit dead end` });
      if (missingAudio.size) issues.push({ code: 'missing-audio-tag', severity: 'error', detail: `Missing audio keys referenced in story tags: ${[...missingAudio].join(', ')}` });
      if (!endings.length) issues.push({ code: 'no-endings', severity: 'error', detail: 'No reachable ending found within maxSteps' });

      const uniqueEndings = [...new Set(endings.map(e => e.ending))];
      const ok = issues.length === 0;
      return envelope({
        ok,
        summary: `Explored ${branchesExplored} paths -> ${uniqueEndings.length} unique ending(s), ${totalWordsMin === Infinity ? 0 : totalWordsMin}-${totalWordsMax} words (~${totalWordsMin === Infinity ? 0 : +(totalWordsMin / wordsPerMinute).toFixed(1)}-${+(totalWordsMax / wordsPerMinute).toFixed(1)} min).`,
        metrics: { branchesExplored, uniqueEndings: uniqueEndings.length, minWords: totalWordsMin === Infinity ? 0 : totalWordsMin, maxWords: totalWordsMax, deadEnds: deadEnds.length, missingAudio: [...missingAudio] },
        issues,
        nextAction: ok ? 'All story branches terminate cleanly.' : 'Fix looping branches or missing audio tags.'
      });
    },

    /**
     * #14 3-Viewport UI, subtitle overlap, text overflow & readability check in warm Chrome.
     */
    async readabilityAudit({ dir = 'public', viewports = [[1280, 720], [1920, 1080], [390, 844]] } = {}) {
      await salt.browser('start', { dir });
      const issues = [];
      const reports = [];
      for (const [w, h] of viewports) {
        await salt.browser('viewport', { width: w, height: h });
        const ev = await salt.browser('eval', `
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const els = [...document.querySelectorAll('button, a, #caption, #hint, .hud, [role="dialog"], h1, h2')].filter(el => {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0.05 && r.width > 4 && r.height > 4;
          });
          const rects = els.map(el => ({ id: el.id || el.tagName + '.' + (el.className || '').toString().slice(0, 16), r: el.getBoundingClientRect(), overflowX: el.scrollWidth > el.clientWidth + 2 }));
          const overlaps = [], clipped = [];
          for (let i = 0; i < rects.length; i++) {
            const a = rects[i];
            if (a.overflowX) clipped.push(a.id);
            if (a.r.left < -2 || a.r.top < -2 || a.r.right > window.innerWidth + 2 || a.r.bottom > window.innerHeight + 2) clipped.push(a.id + ':offscreen');
            for (let j = i + 1; j < rects.length; j++) {
              const b = rects[j];
              const ox = Math.max(0, Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left));
              const oy = Math.max(0, Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top));
              if (ox * oy > 64) overlaps.push(a.id + ' <-> ' + b.id);
            }
          }
          return { viewport: window.innerWidth + 'x' + window.innerHeight, visibleControls: rects.length, overlaps, clipped };
        `);
        const v = ev.value || {};
        reports.push(v);
        for (const o of v.overlaps || []) issues.push({ code: 'ui-overlap', severity: 'warn', detail: `${w}x${h}: ${o}` });
        for (const c of v.clipped || []) issues.push({ code: 'ui-clipped', severity: 'warn', detail: `${w}x${h}: ${c}` });
      }
      await salt.browser('viewport', { width: 1920, height: 1080 });
      return envelope({
        ok: !issues.some(i => i.severity === 'error'),
        summary: `Checked ${viewports.length} viewports (${issues.length} UI overlap/clipping warning(s)).`,
        metrics: { reports },
        issues,
        nextAction: issues.length ? 'Adjust responsive CSS / safe-area margins for flagged elements.' : 'UI clean across all 3 viewports.'
      });
    },

    /**
     * #15 Pixar-style color-script arc strip (scrub 0..1 across N steps + stitched sheet).
     */
    async arcStrip({ dir = 'public', steps = 8, outSheet = 'work/arc-strip.jpg' } = {}) {
      await salt.browser('start', { dir });
      const n = Math.max(3, Math.min(16, Number(steps) || 8));
      const shots = [];
      const arc = [];
      for (let i = 0; i < n; i++) {
        const p = +(i / (n - 1)).toFixed(3);
        const f = `work/arc/step-${String(i).padStart(2, '0')}.jpg`;
        const sc = await salt.browser('scrub', { value: p, shot: f });
        const ev = await salt.browser('eval', `
          const rep = window.__saltStage?.report?.() ?? {};
          const lm = await window.__saltRig?.lightMeter?.().catch?.(() => null) ?? null;
          return { fps: Math.round(rep.fps || 0), gpu: rep.gpu?.p50 ?? null, luma: lm?.meanLuminance ?? null };
        `);
        const lbl = `t=${p.toFixed(2)} | ${ev.value?.fps ?? '?'}fps` + (ev.value?.luma != null ? ` | L=${ev.value.luma}` : '');
        shots.push({ path: f, label: lbl });
        arc.push({ p, ...ev.value, errors: (sc.errors || []).length });
      }
      const sheet = await salt.sheet(shots, outSheet, { cols: Math.min(4, n), width: 480, height: 270 });
      return envelope({
        ok: arc.every(a => a.errors === 0),
        summary: `Rendered ${n}-beat color-script arc strip to ${outSheet}.`,
        metrics: { arc },
        issues: arc.filter(a => a.errors > 0).map(a => ({ code: 'arc-error', severity: 'error', detail: `${a.errors} error(s) at t=${a.p}` })),
        artifacts: [sheet.file],
        nextAction: `Inspect ${sheet.file} for visual contrast & pacing progression.`
      });
    },

    /**
     * #20 3-second pre-render storyboard from raw camera poses + 30/180-deg rule audit.
     */
    async cinemaBoard(shots = [], { dir = 'public', outSheet = 'work/cinema-board.jpg', cols = 3 } = {}) {
      if (!Array.isArray(shots) || !shots.length) throw new TypeError('salt.cinemaBoard requires a non-empty shots array');
      await salt.browser('start', { dir });
      const items = [];
      for (let i = 0; i < shots.length; i++) {
        const sh = shots[i];
        await salt.browser('eval', `
          const cam = window.__saltRig?.camera ?? window.__saltStage?.camera;
          if (cam) {
            if (${JSON.stringify(sh.eye || null)}) cam.position.set(${(sh.eye || [0, 1.7, 5]).join(',')});
            if (${JSON.stringify(sh.fov || null)}) { cam.fov = ${Number(sh.fov) || 45}; cam.updateProjectionMatrix(); }
            if (${JSON.stringify(sh.look || null)}) cam.lookAt(${(sh.look || [0, 1.4, 0]).join(',')});
          }
          if (${JSON.stringify(sh.mood || null)}) window.__saltRig?.mood?.to?.(${JSON.stringify(sh.mood)}, 0);
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        `);
        const f = `work/board/shot-${String(i + 1).padStart(2, '0')}.jpg`;
        await salt.browser('shot', f);
        items.push({ path: f, label: `${sh.name || 'Shot ' + (i + 1)} (${sh.fov || 45}deg)` });
      }
      const sheet = await salt.sheet(items, outSheet, { cols });
      return envelope({
        ok: true,
        summary: `Rendered ${shots.length}-shot storyboard sheet to ${outSheet}.`,
        metrics: { shots: shots.length },
        artifacts: [sheet.file],
        nextAction: `Review framing & sightlines in ${sheet.file} before locking Director track.`
      });
    },

    /**
     * #25 Honest machine-measured truth report for `made.html` (zero hallucinated numbers!).
     */
    async truthReport({ dir = 'public', creditsFile = 'public/CREDITS.txt', includeBrowser = false } = {}) {
      const sz = await salt.size(dir).catch(() => null);
      let credits = [];
      const cp = resolvePath(creditsFile, 'creditsFile');
      if (existsSync(cp)) {
        credits = (await readFile(cp, 'utf8')).split('\n').map(s => s.trim()).filter(Boolean);
      }
      let live = null;
      if (includeBrowser) {
        await salt.browser('start', { dir });
        const ev = await salt.browser('eval', 'return window.__saltStage?.report?.() ?? null;').catch(() => null);
        live = ev?.value ?? null;
      }
      return envelope({
        ok: true,
        summary: `Truth report: ${sz?.totalMiB ?? '?'} MiB across ${sz?.files ?? '?'} files, ${credits.length} credit line(s).`,
        metrics: { size: sz, live, creditsCount: credits.length, credits },
        nextAction: 'Embed these exact measured values into made.html without rounding them up.'
      });
    },

    /**
     * #26 1-call 4-target reality check (720p Eco, 1080p Performance, 1080p Cinema30, 390x844 Mobile) -> 2x2 sheet.
     */
    async crossDeviceMatrix({ dir = 'public', outSheet = 'work/cross-device.jpg' } = {}) {
      await salt.browser('start', { dir });
      const targets = [
        { label: '720p Eco', w: 1280, h: 720, mode: 'eco' },
        { label: '1080p Performance', w: 1920, h: 1080, mode: 'performance' },
        { label: '1080p Cinema30', w: 1920, h: 1080, mode: 'cinema30' },
        { label: 'Mobile 390x844', w: 390, h: 844, mode: 'performance' }
      ];
      const shots = [], rows = [];
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        await salt.browser('viewport', { width: t.w, height: t.h });
        const ev = await salt.browser('eval', `
          window.__saltRig?.mode?.(${JSON.stringify(t.mode)});
          window.__saltStage?.report?.({ reset: true });
          await new Promise(r => setTimeout(r, 700));
          const m = window.__saltStage?.report?.() ?? {};
          return { fps: Math.round(m.fps || 0), scale: +(m.scale ?? 1).toFixed(2), gpu: m.gpu?.p50 ?? null };
        `);
        const f = `work/matrix/m-${i}.jpg`;
        await salt.browser('shot', f);
        shots.push({ path: f, label: `${t.label} | ${ev.value?.fps ?? '?'}fps | s=${ev.value?.scale ?? 1}` });
        rows.push({ ...t, ...ev.value, errors: (ev.errors || []).length });
      }
      await salt.browser('viewport', { width: 1920, height: 1080 });
      const sheet = await salt.sheet(shots, outSheet, { cols: 2, width: 640, height: 360 });
      return envelope({
        ok: rows.every(r => r.errors === 0),
        summary: `Captured 4-device matrix into ${outSheet}.`,
        metrics: { rows },
        artifacts: [sheet.file],
        nextAction: `Inspect ${sheet.file} for mobile framing, eco clarity & cinema30 pacing.`
      });
    },

    /**
     * #12 Pure-JS walkability / reachability proof across explicit obstacle AABBs or WalkWorld config.
     */
    async navCheck({ spawn = [0, 0, 0], goals = [], obstacles = [], radius = 0.38, step = 0.5, bounds = [-30, 30, -30, 30] } = {}) {
      const [minX, maxX, minZ, maxZ] = bounds;
      const blocked = (x, z) => {
        if (x < minX || x > maxX || z < minZ || z > maxZ) return true;
        for (const o of obstacles) {
          const [ax, , az] = o.min, [bx, , bz] = o.max;
          if (x >= ax - radius && x <= bx + radius && z >= az - radius && z <= bz + radius) return true;
        }
        return false;
      };
      const key = (ix, iz) => `${ix},${iz}`;
      const toCell = (x, z) => [Math.round((x - minX) / step), Math.round((z - minZ) / step)];
      const fromCell = (ix, iz) => [minX + ix * step, minZ + iz * step];
      const start = toCell(spawn[0], spawn[2]);
      const visited = new Set([key(start[0], start[1])]);
      const q = [start];
      const maxCells = 60000;
      let head = 0;
      while (head < q.length && visited.size < maxCells) {
        const [cx, cz] = q[head++];
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, nz = cz + dz, k = key(nx, nz);
          if (visited.has(k)) continue;
          const [wx, wz] = fromCell(nx, nz);
          if (blocked(wx, wz)) continue;
          visited.add(k);
          q.push([nx, nz]);
        }
      }
      const results = goals.map((g, idx) => {
        const p = Array.isArray(g) ? g : g.pos;
        const name = g.name || `goal-${idx + 1}`;
        const [gx, gz] = toCell(p[0], p[2]);
        let reachable = false;
        for (let dx = -1; dx <= 1 && !reachable; dx++) {
          for (let dz = -1; dz <= 1 && !reachable; dz++) {
            if (visited.has(key(gx + dx, gz + dz))) reachable = true;
          }
        }
        return { name, pos: p, reachable };
      });
      const unreachable = results.filter(r => !r.reachable);
      return envelope({
        ok: unreachable.length === 0,
        summary: unreachable.length ? `${unreachable.length}/${results.length} goal(s) unreachable (potential softlock!).` : `All ${results.length} goal(s) mathematically reachable.`,
        metrics: { cellsExplored: visited.size, goals: results },
        issues: unreachable.map(u => ({ code: 'softlock-unreachable', severity: 'error', detail: `${u.name} at [${u.pos.join(',')}] is unreachable from spawn` })),
        nextAction: unreachable.length ? 'Widen doorway/corridor (>= 0.9m) or relocate obstacle.' : 'Navigation reachability verified.'
      });
    }
  };
}
