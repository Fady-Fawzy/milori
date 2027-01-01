// Snip: a rectangle drawn on the page or the whiteboard becomes a sharp picture, with what is written there, ready to paste.
let tool = null;

export default function snip(app) {
  async function start() {
    const [{ snipper }] = await Promise.all([import('./snip/cut.js'), app.style('snip')]);
    (tool ??= snipper(app)).toggle();
  }
  app.command('snip', start, 'S', () => !!app.doc || app.alone);
  return { tools: [{ name: 'snip', label: 'Snip', why: 'Copies a piece of the page as a picture', icon: 'snip', board: true, words: 'screenshot crop capture copy picture قص لقطة صورة نسخ جزء سكرين' }] };
}
