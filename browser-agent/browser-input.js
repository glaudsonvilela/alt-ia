export const MANUAL_ACTIONS = new Set(['manual-click', 'manual-move', 'type', 'key', 'scroll']);
const wheelChannels = new WeakMap();
async function wheelAt(session, x, y, dx, dy) {
  const page = session.page;
  let channel = wheelChannels.get(page);
  if (!channel) {
    channel = session.context.newCDPSession(page);
    wheelChannels.set(page, channel);
    page.once?.('close', () => wheelChannels.delete(page));
  }
  try {
    // Wheel events already carry their target point. A separate mouse.move
    // waits for an extra compositor frame for every scroll event.
    await (await channel).send('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x, y, deltaX: dx, deltaY: dy, modifiers: 0,
    });
  } catch (error) { wheelChannels.delete(page); throw error; }
}
export async function manualInput(session, action, data) {
  if (!MANUAL_ACTIONS.has(action)) throw Error('Ação inválida.');
  if (action === 'manual-click' || action === 'manual-move') {
      const x = Number(data.x), y = Number(data.y);
      if (![x, y].every(Number.isFinite) || x < 0 || x > 1280 || y < 0 || y > 720) throw Error('Clique inválido.');
      if (action === 'manual-click') await session.page.mouse.click(x, y);
      else await session.page.mouse.move(x, y);
      session.status = 'Navegação manual';
      session.cursor = { x, y };
    } else if (action === 'type') {
      const value = String(data.value || '');
      if (value.length > 500) throw Error('Texto muito longo.');
      await session.page.keyboard.insertText(value);
      session.status = 'Texto digitado manualmente';
    } else if (action === 'key') {
      if (!['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'ControlOrMeta+A'].includes(data.key)) throw Error('Tecla inválida.');
      await session.page.keyboard.press(data.key);
      session.status = 'Navegação manual';
    } else if (action === 'scroll') {
      const dx = Number(data.dx ?? 0), dy = Number(data.dy ?? 0);
      if (![dx, dy].every(Number.isFinite) || Math.abs(dx) > 20000 || Math.abs(dy) > 20000) throw Error('Rolagem inválida.');
      if (data.x !== undefined || data.y !== undefined) {
        const x = Number(data.x), y = Number(data.y);
        if (![x, y].every(Number.isFinite) || x < 0 || x > 1280 || y < 0 || y > 720) throw Error('Posição inválida.');
        if (dx || dy) await wheelAt(session, x, y, dx, dy);
        session.cursor = { x, y };
      } else if (dx || dy) await session.page.mouse.wheel(dx, dy);
      session.status = 'Rolando a página';

  }
}

export async function manualBatch(session, actions) {
  if (!Array.isArray(actions) || !actions.length || actions.length > 12 || actions.some(item => !item || !MANUAL_ACTIONS.has(item.path) || !item.payload || typeof item.payload !== 'object')) throw Error('Entrada inválida.');
  for (const { path, payload } of actions) await manualInput(session, path, payload);
}
