import { describe, it, expect, vi, afterEach } from 'vitest';

import { IMAGE_FILENAME, downloadBlob } from '../download.js';

const { createObjectURL, revokeObjectURL } = URL;

afterEach(() => {
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('downloadBlob', () => {
  it('saves the blob under the name, and frees its URL afterwards', () => {
    vi.useFakeTimers();
    // jsdom has neither.
    const revoke = vi.fn();
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:image'),
      revokeObjectURL: revoke,
    });
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
      function (this: HTMLAnchorElement) {
        clicked.push(this);
      }
    );

    const blob = new Blob(['x']);
    downloadBlob(blob, IMAGE_FILENAME);

    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('protvista.png');
    expect(clicked[0].href).toBe('blob:image');
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:image');
  });
});
