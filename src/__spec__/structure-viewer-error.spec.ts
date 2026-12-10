/**
 * The 3D viewer is downloaded separately from the structure panel, so it can
 * fail after the panel itself has loaded. The panel must say so, and tell the
 * host page, instead of leaving an empty space.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';

const viewer = vi.hoisted(() => ({ fails: true }));

vi.unmock('../protvista-uniprot-structure');
vi.mock('@nightingale-elements/nightingale-structure', () => ({
  get default() {
    if (viewer.fails) throw new Error('chunk failed');
    return class extends HTMLElement {};
  },
}));

const MESSAGE = '.protvista-uniprot-structure__error[role="alert"]';

const createPanel = async () => {
  await import('../protvista-uniprot-structure');
  return document.createElement('protvista-uniprot-structure');
};

beforeEach(() => {
  viewer.fails = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('shows a message and dispatches an event, then recovers', async () => {
  const onError = vi.fn();
  document.body.addEventListener('structure-viewer-error', onError, {
    once: true,
  });
  const panel = await createPanel();
  panel.structureId = '1AAP';
  document.body.append(panel);

  await vi.waitFor(() => expect(panel.querySelector(MESSAGE)).not.toBeNull());
  expect(panel.querySelector('nightingale-structure')).toBeNull();
  expect(onError).toHaveBeenCalledOnce();
  expect(onError.mock.calls[0][0].detail.error).toBeInstanceOf(Error);

  // Putting the panel back on the page tries again.
  viewer.fails = false;
  panel.remove();
  document.body.append(panel);
  await vi.waitFor(() => expect(panel.querySelector(MESSAGE)).toBeNull());
  expect(panel.querySelector('nightingale-structure')).not.toBeNull();
});

it('shows no message when there is no structure to draw', async () => {
  const panel = await createPanel();
  const failed = new Promise((resolve) => {
    panel.addEventListener('structure-viewer-error', resolve, { once: true });
  });
  document.body.append(panel);
  await failed;
  await panel.updateComplete;
  expect(panel.querySelector(MESSAGE)).toBeNull();
});
