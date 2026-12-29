#!/usr/bin/env python3
"""Refresh public/demo/index.html from the real app.

The demo page keeps its own fake server, demo controls, logos and intro markup.
This swaps in the current public/styles.css and public/app.js (with the small
demo-only tweaks below), so the demo always matches the live app.

    python3 scripts/build-demo.py
"""
import pathlib
import re
import sys

root = pathlib.Path(__file__).resolve().parent.parent
demo_path = root / 'public' / 'demo' / 'index.html'
css = (root / 'public' / 'styles.css').read_text()
app = (root / 'public' / 'app.js').read_text()
demo = demo_path.read_text()


def sub(text, old, new, count=1):
    if old not in text:
        sys.exit(f'build-demo: could not find {old[:70]!r}')
    return text.replace(old, new, count)


# --- demo tweaks to app.js ---
app = app.replace('#/', '#')  # the demo runs in a frame, so routes are #home not #/home
app = sub(app, "const needsInstall = isIOS && !isStandalone;", "const needsInstall = false;")
app = sub(app, "  async function ensurePush() {\n",
          "  async function ensurePush() {\n    if (state.config.demo) { await new Promise((r) => setTimeout(r, 450)); return true; }\n")
app = sub(app, "  async function currentSubscription() {\n",
          "  async function currentSubscription() {\n    if (state.config.demo) return { endpoint: 'demo', unsubscribe: async () => true };\n")
app = app.replace("src: '/logo-small.png'", 'src: window.__LOGO_S').replace("src: '/logo-square.png'", 'src: window.__LOGO')
app = sub(app, "placeholder: 'First and last name', autocomplete",
          "placeholder: 'First and last name', value: 'Neil Moore', autocomplete")
app = sub(app, 'function runIntro() {', 'function runIntro(force) {')
app = sub(app, "    const seen = sessionStorage.getItem('tc_intro');\n    if (seen || reduceMotion) {",
          "    let seen = null; try { seen = sessionStorage.getItem('tc_intro'); } catch (_) { /* sandboxed */ }\n    if ((seen && !force) || reduceMotion) {")
app = sub(app, "    sessionStorage.setItem('tc_intro', '1');",
          "    try { sessionStorage.setItem('tc_intro', '1'); } catch (_) { /* sandboxed */ }")
app = sub(app, "    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});\n", '')
app = sub(app, '  boot();\n})();', '  window.__tc = { state, go, runIntro, toast };\n  boot();\n})();')

# --- swap the blocks: first <style> is the app CSS; the last big <script> is app.js ---
m = re.search(r'<style>\n(.*?)</style>', demo, re.S)
demo = demo[:m.start(1)] + css.rstrip('\n') + '\n' + demo[m.end(1):]

# app.js is the script block that contains "window.__tc ="
blocks = [b for b in re.finditer(r'<script>\n?(.*?)</script>', demo, re.S) if 'window.__tc = {' in b.group(1)]
if len(blocks) != 1:
    sys.exit('build-demo: could not find the app script block')
b = blocks[0]
demo = demo[:b.start(1)] + app.rstrip('\n') + '\n' + demo[b.end(1):]

# Drop the old separately-added zoom blocker (it now lives in app.js).
demo = re.sub(r"<script>\['gesturestart'.*?</script>\n", '', demo, flags=re.S)

demo_path.write_text(demo)
print(f'build-demo: wrote {demo_path.relative_to(root)} ({len(demo) // 1024} KB)')
