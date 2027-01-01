// Calls between a page and its worker. Either side can call the other.
// A handler returns a value, or withTransfer(value, [buffers]) to hand over memory instead of copying it.
class Handover { constructor(value, list) { this.value = value; this.list = list; } }
export const withTransfer = (value, list) => new Handover(value, list);

export function connect(port, handlers = {}) {
  let next = 0, dead = null;
  const waiting = new Map();
  // A worker that could not even be loaded never answers. Its error comes without a message; one with a message is a slip inside a worker that goes on.
  if (typeof Worker === 'function' && port instanceof Worker) port.addEventListener('error', e => { if (e.message) return; dead = new Error('A part of ReadPDF could not be started. Load this page again.'); for (const w of waiting.values()) w.reject(dead); waiting.clear(); });
  port.addEventListener('message', async ({ data: m }) => {
    if (m.reply !== undefined) {
      const w = waiting.get(m.reply);
      waiting.delete(m.reply);
      if (m.error) w?.reject(Object.assign(new Error(m.error.message), { name: m.error.name }));
      else w?.resolve(m.value);
      return;
    }
    try {
      const out = await handlers[m.call](m.args);
      const moved = out instanceof Handover;
      if (m.id !== undefined) port.postMessage({ reply: m.id, value: moved ? out.value : out }, moved ? out.list : []);
    } catch (e) {
      if (m.id === undefined) throw e;
      port.postMessage({ reply: m.id, error: { name: e.name, message: String(e.message ?? e) } });
    }
  });
  return {
    call: (call, args, transfer = []) => new Promise((resolve, reject) => {
      if (dead) return reject(dead);
      waiting.set(++next, { resolve, reject });
      port.postMessage({ call, args, id: next }, transfer);
    }),
    send: (call, args, transfer = []) => port.postMessage({ call, args }, transfer),
  };
}
