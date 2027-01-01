// Presenting: one page at a time on the whole screen, as slides are shown, with a laser pointer and a pen that vanishes.
let show = null;

export default function present(app) {
  async function start() {
    // The browser gives the whole screen only for a press of this moment, so it is asked before anything is loaded.
    const full = !document.fullscreenElement && document.documentElement.requestFullscreen?.().then(() => true, () => false);
    const [{ presenter }] = await Promise.all([import('./present/show.js'), app.style('present')]);
    (show ??= presenter(app)).toggle(full);
  }
  app.command('present', start, 'Shift+P', () => !!app.doc);
  return { tools: [{ name: 'present', label: 'Present', why: 'One page at a time on the whole screen', icon: 'present', words: 'slides projector laser powerpoint عرض تقديمي بروجكتور شرائح ليزر' }] };
}
