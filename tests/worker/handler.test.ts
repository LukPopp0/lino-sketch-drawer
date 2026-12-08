import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/model/settings';
import { handleMessage } from '../../src/worker/handler';

describe('handleMessage', () => {
  it('returns an error response instead of throwing when run() throws', () => {
    const pipeline = {
      setImage: () => {},
      run: () => {
        throw new Error('no image');
      },
    };
    const res = handleMessage(pipeline, { type: 'render', id: 7, settings: DEFAULT_SETTINGS });
    expect(res).toEqual({ type: 'error', id: 7, message: 'no image' });
  });
});
