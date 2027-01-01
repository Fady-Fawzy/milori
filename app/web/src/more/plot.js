// Draw a graph: type formulas and lay them onto the page or whiteboard as pen ink.
export default function plotFeature(app) {
  let onBoard = false, open = null;
  const watch = e => {
    const b = app.board;
    if (b?.sheet.contains(e.target) || b?.sheet.parentElement?.contains(e.target)) onBoard = true;
    else if (app.desk.contains(e.target)) onBoard = false;
  };
  addEventListener('focusin', watch, true);
  addEventListener('pointerdown', watch, true);

  app.command('plot', app.withInk(async () => {
    const useBoard = !!(app.board?.seen && (onBoard || app.board.active || app.board.covers));
    await app.style('plot');
    open ??= (await import('./plot/panel.js')).openPlot;
    open(app, { useBoard });
  }));

  return {
    tools: [{
      name: 'plot',
      label: 'Draw a graph',
      why: 'Draws a formula as ink',
      icon: 'graph',
      board: true,
      words: 'plot function curve math equation رسم دالة منحنى رياضيات جراف معادلة',
    }],
  };
}
