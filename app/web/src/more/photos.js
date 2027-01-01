// Pages from photos: turns phone photos of notebook or book pages into one clean PDF on this device.
export function photos(app) {
  let mod = null;
  const open = async files => {
    await app.style('photos');
    mod ??= await import('./photos/panel.js');
    return mod.open(app, files);
  };
  app.command('photos', open);
  return {
    tools: [{
      name: 'photos',
      label: 'Pages from photos',
      why: 'Makes one clean PDF of photos of pages',
      icon: 'photos',
      words: 'images scan scanner notebook camera صور ورق سكانر كراسة تصوير مسح صفحات',
      when: () => true,
    }],
  };
}
