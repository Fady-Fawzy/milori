// Searching in every PDF. The application reads the PDFs of the whole library itself, so its library is where this is done.
import { searchAll } from '../platform.js';
export default function everywhere(app) {
  app.command('everywhere', () => searchAll(app.find.words), 'Ctrl+Shift+F');
  return { tools: [{ name: 'everywhere', label: 'Search in all your PDFs', why: 'Find a sentence in any PDF of your library', icon: 'search', words: 'all files books بحث كل الملفات الكتب دور', when: () => true, typed: words => ({ label: `Search all PDFs for “${words}”`, icon: 'search', run: () => searchAll(words) }) }] };
}
