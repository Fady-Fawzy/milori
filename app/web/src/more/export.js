// A copy of the PDF with the handwriting in it, to hand to someone.
export default function save(app) {
  const run = () => import('./export/run.js').then(m => m.save(app)).catch(e => { console.error(e); app.say(`The PDF could not be saved: ${e.message}`, { bad: true }); });
  app.command('save-pdf', run, 'Ctrl+S', () => !!app.doc);
  app.command('board-pdf', async () => {
    if (!app.alone) return; const { id, name } = app.board;
    try {
      const m = await import('./export/run.js'); if (!app.alone || app.board.id !== id) return;
      await m.saveBoard(app, { id, name });
    } catch (e) { console.error(e); app.say(`The PDF could not be made: ${e.message}`, { bad: true }); }
  }, 'Ctrl+S', () => app.alone);
  return { tools: [{ name: 'save-pdf', label: 'Save as PDF with my writing', why: 'A copy with your writing in it, to give to someone', icon: 'save', words: 'export share send download حفظ تصدير مشاركة ارسال' }] };
}
